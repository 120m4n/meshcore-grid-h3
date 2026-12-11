package handlers

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"meshcore-map/api/internal/config"
	"meshcore-map/api/internal/h3util"
)

// Contrato: apps/web/docs/import-contract.md.
const (
	importMaxBytes    = 5 << 20
	importMaxRejected = 50 // cuántas filas rechazadas se devuelven en la respuesta

	// Rectángulo holgado de Colombia (igual a COLOMBIA_BOUNDS del frontend): fuera
	// de él no se rechaza nada, solo se cuenta para que el admin lo vea al revisar.
	areaMinLat, areaMaxLat = -5.0, 14.0
	areaMinLon, areaMaxLon = -82.0, -66.0
)

type ImportHandler struct {
	DB  *sql.DB
	Cfg config.Config
}

type importRow struct {
	Remitente, FechaHora string
	Lat, Lon             float64
	Saltos               sql.NullInt64
	H3                   string
}

type importRejected struct {
	Line   int    `json:"line"`
	Reason string `json:"reason"`
}

type importParsed struct {
	Rows       []importRow
	Rejected   []importRejected
	Duplicates int
}

// parseImportCSV valida el CSV según el contrato y deduplica por
// (remitente, lat, lon). `texto` y demás columnas se ignoran a propósito.
func parseImportCSV(data []byte, resolution int) (*importParsed, error) {
	data = bytes.TrimPrefix(data, []byte{0xEF, 0xBB, 0xBF}) // BOM UTF-8
	r := csv.NewReader(bytes.NewReader(data))
	r.FieldsPerRecord = -1

	head, err := r.Read()
	if err != nil {
		return nil, errors.New("archivo vacío o cabecera ilegible")
	}
	idx := map[string]int{}
	for i, h := range head {
		idx[strings.TrimSpace(h)] = i
	}
	var missing []string
	for _, c := range []string{"lat", "lon", "fecha_hora", "remitente"} {
		if _, ok := idx[c]; !ok {
			missing = append(missing, c)
		}
	}
	if len(missing) > 0 {
		return nil, fmt.Errorf("faltan columnas obligatorias: %s", strings.Join(missing, ", "))
	}
	iSal, hasSal := idx["saltos"]

	out := &importParsed{}
	seen := map[string]bool{}
	for {
		rec, err := r.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			var pe *csv.ParseError
			line := 0
			if errors.As(err, &pe) {
				line = pe.Line
			}
			out.Rejected = append(out.Rejected, importRejected{line, "CSV mal formado"})
			continue
		}
		line, _ := r.FieldPos(0)
		if len(rec) < len(head) {
			out.Rejected = append(out.Rejected, importRejected{line, "menos columnas que la cabecera"})
			continue
		}
		lat, e1 := strconv.ParseFloat(strings.TrimSpace(rec[idx["lat"]]), 64)
		if e1 != nil || math.IsNaN(lat) || math.IsInf(lat, 0) || lat < -90 || lat > 90 {
			out.Rejected = append(out.Rejected, importRejected{line, "lat inválida"})
			continue
		}
		lon, e2 := strconv.ParseFloat(strings.TrimSpace(rec[idx["lon"]]), 64)
		if e2 != nil || math.IsNaN(lon) || math.IsInf(lon, 0) || lon < -180 || lon > 180 {
			out.Rejected = append(out.Rejected, importRejected{line, "lon inválida"})
			continue
		}
		var saltos sql.NullInt64
		if hasSal && strings.TrimSpace(rec[iSal]) != "" {
			s, err := strconv.ParseInt(strings.TrimSpace(rec[iSal]), 10, 64)
			if err != nil || s < 0 {
				out.Rejected = append(out.Rejected, importRejected{line, "saltos inválido"})
				continue
			}
			saltos = sql.NullInt64{Int64: s, Valid: true}
		}
		rem := rec[idx["remitente"]]
		key := fmt.Sprintf("%q|%v|%v", rem, lat, lon)
		if seen[key] {
			out.Duplicates++
			continue
		}
		seen[key] = true
		out.Rows = append(out.Rows, importRow{
			Remitente: rem, FechaHora: rec[idx["fecha_hora"]], Lat: lat, Lon: lon,
			Saltos: saltos, H3: h3util.CellFromLatLon(lat, lon, resolution),
		})
	}
	return out, nil
}

// saveImportFailed responde a un fallo al guardar el lote y deja la causa en el
// log. Un uploader que ya no existe (violación de FK: JWT firmado válido pero de
// un usuario que no está en esta base, p.ej. tras restaurar/resetear la DB) es una
// sesión inválida, no un error del servidor.
func saveImportFailed(c *gin.Context, err error) {
	log.Printf("imports: no se pudo guardar el lote: %v", err)
	if strings.Contains(err.Error(), "FOREIGN KEY") {
		respondError(c, http.StatusUnauthorized, "sesión inválida: cierra sesión y vuelve a ingresar")
		return
	}
	respondError(c, http.StatusInternalServerError, "no se pudo guardar el lote")
}

// Create: POST /imports (multipart, campo "file"). El servidor revalida y
// recalcula H3; el lote queda 'pending' hasta que un admin lo revise.
func (h *ImportHandler) Create(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, importMaxBytes+(64<<10))
	fh, err := c.FormFile("file")
	if err != nil {
		respondError(c, http.StatusBadRequest, "se requiere el campo 'file' (CSV, máx. 5 MB)")
		return
	}
	if fh.Size > importMaxBytes {
		respondError(c, http.StatusRequestEntityTooLarge, "archivo mayor a 5 MB")
		return
	}
	f, err := fh.Open()
	if err != nil {
		respondError(c, http.StatusBadRequest, "no se pudo leer el archivo")
		return
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, importMaxBytes+1))
	if err != nil || len(data) > importMaxBytes {
		respondError(c, http.StatusBadRequest, "no se pudo leer el archivo")
		return
	}

	p, err := parseImportCSV(data, h.Cfg.H3Resolution)
	if err != nil {
		respondError(c, http.StatusBadRequest, err.Error())
		return
	}
	if len(p.Rows) == 0 {
		respondError(c, http.StatusBadRequest, "el archivo no tiene filas válidas")
		return
	}

	minLat, maxLat, minLon, maxLon, outside := 91.0, -91.0, 181.0, -181.0, 0
	for _, r := range p.Rows {
		minLat, maxLat = math.Min(minLat, r.Lat), math.Max(maxLat, r.Lat)
		minLon, maxLon = math.Min(minLon, r.Lon), math.Max(maxLon, r.Lon)
		if r.Lat < areaMinLat || r.Lat > areaMaxLat || r.Lon < areaMinLon || r.Lon > areaMaxLon {
			outside++
		}
	}

	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	userID, _ := c.Get("user_id")
	batchID := uuid.NewString()

	tx, err := h.DB.Begin()
	if err != nil {
		saveImportFailed(c, err)
		return
	}
	defer tx.Rollback()

	_, err = tx.Exec(
		`INSERT INTO import_batches
		 (id, uploader_id, filename, sha256, row_count, duplicates, rejected_count, outside_count,
		  min_lat, max_lat, min_lon, max_lon, status)
		 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'pending')`,
		batchID, userID, fh.Filename, hash, len(p.Rows), p.Duplicates, len(p.Rejected), outside,
		minLat, maxLat, minLon, maxLon,
	)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			respondError(c, http.StatusConflict, "este archivo ya fue enviado y está pendiente o aprobado")
			return
		}
		saveImportFailed(c, err)
		return
	}
	stmt, err := tx.Prepare(
		`INSERT INTO import_rows (batch_id, remitente, fecha_hora, lat, lon, saltos, h3_index) VALUES (?,?,?,?,?,?,?)`)
	if err != nil {
		saveImportFailed(c, err)
		return
	}
	defer stmt.Close()
	for _, r := range p.Rows {
		if _, err := stmt.Exec(batchID, r.Remitente, r.FechaHora, r.Lat, r.Lon, r.Saltos, r.H3); err != nil {
			saveImportFailed(c, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		saveImportFailed(c, err)
		return
	}

	shown := p.Rejected
	if len(shown) > importMaxRejected {
		shown = shown[:importMaxRejected]
	}
	c.JSON(http.StatusCreated, gin.H{
		"id": batchID, "status": "pending",
		"rows": len(p.Rows), "duplicates": p.Duplicates, "outside_area": outside,
		"rejected_total": len(p.Rejected), "rejected": shown,
		"message": "Archivo enviado, queda pendiente de revisión por un administrador.",
	})
}
