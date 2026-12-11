package handlers

import (
	"database/sql"
	"net/http"

	"github.com/gin-gonic/gin"
)

// importQualitySQL traduce los saltos de un registro (columna s) a calidad
// 0..3 en la misma escala de reports.signal_quality: 0 saltos=excelente(3),
// 1=buena(2), 2 o más=débil(1), sin dato=buena(2).
const importQualitySQL = `CASE WHEN s IS NULL THEN 2 WHEN s = 0 THEN 3 WHEN s = 1 THEN 2 ELSE 1 END`

// approvedUniqueImportRows: una fila por (remitente, lat, lon) entre todos los
// lotes aprobados (dedupe entre lotes; si repiten con distintos saltos gana el
// peor, MAX). Columnas: h3_index, s (saltos o NULL), ra (reviewed_at del lote).
// extraWhere se pega tal cual al WHERE (p.ej. "AND r.h3_index = ?").
func approvedUniqueImportRows(extraWhere string) string {
	return `SELECT r.h3_index AS h3_index, MAX(r.saltos) AS s, MAX(b.reviewed_at) AS ra
		FROM import_rows r JOIN import_batches b ON b.id = r.batch_id
		WHERE b.status = 'approved' ` + extraWhere + `
		GROUP BY r.remitente, r.lat, r.lon`
}

type importBatch struct {
	ID          string  `json:"id"`
	Filename    string  `json:"filename"`
	Uploader    string  `json:"uploader"`
	Rows        int     `json:"rows"`
	Duplicates  int     `json:"duplicates"`
	Rejected    int     `json:"rejected"`
	OutsideArea int     `json:"outside_area"`
	MinLat      float64 `json:"min_lat"`
	MaxLat      float64 `json:"max_lat"`
	MinLon      float64 `json:"min_lon"`
	MaxLon      float64 `json:"max_lon"`
	Status      string  `json:"status"`
	Reviewer    *string `json:"reviewer"`
	ReviewedAt  *string `json:"reviewed_at"`
	ReviewNote  *string `json:"review_note"`
	CreatedAt   string  `json:"created_at"`
	Mine        bool    `json:"mine"` // lo subió quien consulta: no puede aprobarlo
}

const importBatchSelect = `
	SELECT b.id, b.filename, COALESCE(u.display_name,''), b.row_count, b.duplicates, b.rejected_count,
	       b.outside_count, b.min_lat, b.max_lat, b.min_lon, b.max_lon, b.status,
	       rv.display_name, b.reviewed_at, b.review_note, b.created_at, b.uploader_id
	FROM import_batches b
	LEFT JOIN users u ON u.id = b.uploader_id
	LEFT JOIN users rv ON rv.id = b.reviewed_by`

func (h *ImportHandler) listBatches(c *gin.Context, where string, args ...any) {
	rows, err := h.DB.Query(importBatchSelect+where+" ORDER BY b.created_at DESC", args...)
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo consultar los lotes")
		return
	}
	defer rows.Close()
	me, _ := c.Get("user_id")
	out := []importBatch{}
	for rows.Next() {
		var b importBatch
		var uploaderID string
		if err := rows.Scan(&b.ID, &b.Filename, &b.Uploader, &b.Rows, &b.Duplicates, &b.Rejected,
			&b.OutsideArea, &b.MinLat, &b.MaxLat, &b.MinLon, &b.MaxLon, &b.Status,
			&b.Reviewer, &b.ReviewedAt, &b.ReviewNote, &b.CreatedAt, &uploaderID); err != nil {
			continue
		}
		b.Mine = uploaderID == me
		out = append(out, b)
	}
	c.JSON(http.StatusOK, out)
}

// Mine: GET /imports/mine — estado de los envíos del propio usuario.
func (h *ImportHandler) Mine(c *gin.Context) {
	uid, _ := c.Get("user_id")
	h.listBatches(c, " WHERE b.uploader_id = ?", uid)
}

// AdminList: GET /admin/imports?status=pending|approved|rejected|revoked (opcional).
func (h *ImportHandler) AdminList(c *gin.Context) {
	if s := c.Query("status"); s != "" {
		h.listBatches(c, " WHERE b.status = ?", s)
		return
	}
	h.listBatches(c, "")
}

type importReviewInput struct {
	Status string `json:"status" binding:"required,oneof=approved rejected revoked"`
	Note   string `json:"note" binding:"max=500"`
}

// Review: PATCH /admin/imports/:id. pending→approved|rejected, approved→revoked.
// Nunca borra filas; quedan reviewed_by/reviewed_at. Nadie aprueba su propio lote.
func (h *ImportHandler) Review(c *gin.Context) {
	var in importReviewInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, http.StatusBadRequest, err.Error())
		return
	}
	id := c.Param("id")
	adminID, _ := c.Get("user_id")

	var uploader, status string
	if err := h.DB.QueryRow(`SELECT uploader_id, status FROM import_batches WHERE id = ?`, id).Scan(&uploader, &status); err != nil {
		respondError(c, http.StatusNotFound, "lote no encontrado")
		return
	}
	from := "pending"
	if in.Status == "revoked" {
		from = "approved"
	}
	if status != from {
		respondError(c, http.StatusConflict, "transición inválida desde el estado "+status)
		return
	}
	if in.Status == "approved" && uploader == adminID {
		respondError(c, http.StatusForbidden, "no puedes aprobar tu propio lote")
		return
	}
	// Estado y recálculo de cell_agg van en una transacción: si el recálculo
	// falla, el lote no cambia de estado (nada a medias).
	tx, err := h.DB.Begin()
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo iniciar la transacción")
		return
	}
	defer tx.Rollback() //nolint:errcheck // no-op si ya hubo Commit

	// WHERE status = from: si dos admins resuelven a la vez, solo uno gana.
	res, err := tx.Exec(
		`UPDATE import_batches SET status = ?, reviewed_by = ?, reviewed_at = datetime('now'), review_note = ?
		 WHERE id = ? AND status = ?`, in.Status, adminID, in.Note, id, from)
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo actualizar el lote")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		respondError(c, http.StatusConflict, "el lote cambió de estado, recarga")
		return
	}

	// Solo aprobar/revocar cambia lo que ven los demás: recalcular las celdas del lote.
	if in.Status != "rejected" {
		rows, err := tx.Query(`SELECT DISTINCT h3_index FROM import_rows WHERE batch_id = ?`, id)
		if err != nil {
			respondError(c, http.StatusInternalServerError, "no se pudo leer las celdas del lote")
			return
		}
		var cells []string
		for rows.Next() {
			var cell string
			if err := rows.Scan(&cell); err == nil {
				cells = append(cells, cell)
			}
		}
		rows.Close()
		for _, cell := range cells {
			if err := recomputeCellAggregate(tx, cell); err != nil {
				respondError(c, http.StatusInternalServerError, "no se pudo recalcular la celda "+cell+": "+err.Error())
				return
			}
		}
	}
	if err := tx.Commit(); err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo confirmar la revisión")
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id, "status": in.Status})
}

type importCell struct {
	H3          string `json:"h3_index"`
	Registros   int    `json:"registros"`
	Saltos      int    `json:"saltos"`
	SaltosUnico *int   `json:"saltos_unico"` // solo celdas únicas; null = sin dato
	Clase       string `json:"clase"`        // buena (>1 registro) | unica
}

// cells agrega por celda en lectura los lotes que elija batchFilter (vista previa
// de pendientes / revisión admin; lo aprobado ya vive en cell_agg). Dedupe por
// (remitente, lat, lon).
// ponytail: se recalcula en cada GET; materializar si los lotes crecen a >100k filas.
func (h *ImportHandler) cells(c *gin.Context, batchFilter string, args ...any) {
	rows, err := h.DB.Query(`
		SELECT h3_index, COUNT(*), COALESCE(SUM(s),0), MAX(s) FROM (
			SELECT r.h3_index AS h3_index, MAX(r.saltos) AS s
			FROM import_rows r JOIN import_batches b ON b.id = r.batch_id
			WHERE `+batchFilter+`
			GROUP BY r.remitente, r.lat, r.lon
		) GROUP BY h3_index ORDER BY h3_index`, args...)
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo consultar las celdas")
		return
	}
	defer rows.Close()
	out := []importCell{}
	for rows.Next() {
		var ic importCell
		var uniq sql.NullInt64
		if err := rows.Scan(&ic.H3, &ic.Registros, &ic.Saltos, &uniq); err != nil {
			continue
		}
		ic.Clase = "unica"
		if ic.Registros > 1 {
			ic.Clase = "buena"
		} else if uniq.Valid {
			v := int(uniq.Int64)
			ic.SaltosUnico = &v
		}
		out = append(out, ic)
	}
	c.JSON(http.StatusOK, out)
}

// MineCells: GET /imports/mine/cells — celdas de MIS lotes aún pendientes (para
// verlas con estilo de «no aprobado»). Las aprobadas ya viven en GET /cells.
func (h *ImportHandler) MineCells(c *gin.Context) {
	uid, _ := c.Get("user_id")
	h.cells(c, "b.status = 'pending' AND b.uploader_id = ?", uid)
}

// AdminBatchCells: GET /admin/imports/:id/cells — vista previa de un lote en cualquier estado.
func (h *ImportHandler) AdminBatchCells(c *gin.Context) { h.cells(c, "b.id = ?", c.Param("id")) }
