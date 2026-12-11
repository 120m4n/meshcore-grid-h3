package handlers

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	_ "github.com/mattn/go-sqlite3"

	"meshcore-map/api/internal/config"
	"meshcore-map/api/internal/db"
)

const importHead = "fecha_hora,remitente,canal,lat,lon,etiqueta,snr,rssi,texto,saltos,ruta,ts_nodo\n"

func TestParseImportCSV(t *testing.T) {
	csv := importHead +
		`d1,A,0,8.298389,-73.623987,,,,"8.29, -73.62",,,` + "\n" + // sin saltos
		`d2,A,0,8.298389,-73.623987,,,,x,3,,` + "\n" + // mismo remitente+punto: duplicado
		`d3,F,0,8.298389,-73.623987,,,,x,3,,` + "\n" + // otro remitente: cuenta
		`d4,B,0,6.8262526,-73.0833929,,,,"6,8262526, -73,0833929",,,` + "\n" + // texto con coma decimal: se ignora
		`d5,C,0,95,0,,,,,1,,` + "\n" + // lat fuera de rango
		`d6,D,0,NaN,0,,,,,1,,` + "\n" + // NaN no debe colarse
		`d7,E,0,5.7,-73.79,,,,,x,,` + "\n" // saltos inválido
	p, err := parseImportCSV([]byte(csv), 8)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Rows) != 3 || p.Duplicates != 1 || len(p.Rejected) != 3 {
		t.Fatalf("rows=%d dup=%d rej=%v", len(p.Rows), p.Duplicates, p.Rejected)
	}
	if p.Rows[0].H3 == "" || p.Rows[0].H3 != p.Rows[1].H3 {
		t.Fatal("h3 debe calcularse en el servidor y ser igual para el mismo punto")
	}
	if _, err := parseImportCSV([]byte("lat,lon\n1,2\n"), 8); err == nil {
		t.Fatal("debe exigir columnas obligatorias")
	}
}

func TestImportCreate(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", ":memory:")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	h := &ImportHandler{DB: sqlDB, Cfg: config.Config{H3Resolution: 8}}
	r := gin.New()
	r.POST("/imports", func(c *gin.Context) { c.Set("user_id", "u1"); h.Create(c) })

	post := func(body string) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		fw, _ := w.CreateFormFile("file", "x.csv")
		fw.Write([]byte(body))
		w.Close()
		req := httptest.NewRequest("POST", "/imports", &buf)
		req.Header.Set("Content-Type", w.FormDataContentType())
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}
	csv := importHead + `d1,A,0,6.66,-73.05,,,,x,2,,` + "\n" + `d2,B,0,5.7,-60.0,,,,x,,,` + "\n"

	rec := post(csv)
	if rec.Code != http.StatusCreated {
		t.Fatalf("code=%d %s", rec.Code, rec.Body)
	}
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	if out["status"] != "pending" || out["rows"].(float64) != 2 || out["outside_area"].(float64) != 1 {
		t.Fatalf("respuesta inesperada: %v", out)
	}
	var n int
	sqlDB.QueryRow(`SELECT COUNT(*) FROM import_rows`).Scan(&n)
	if n != 2 {
		t.Fatalf("import_rows=%d", n)
	}
	if rec := post(csv); rec.Code != http.StatusConflict {
		t.Fatalf("reenvío del mismo archivo: code=%d", rec.Code)
	}
	if rec := post(importHead + "d,A,0,95,0,,,,,,,\n"); rec.Code != http.StatusBadRequest {
		t.Fatalf("sin filas válidas: code=%d", rec.Code)
	}
}

func TestImportReviewFlow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", ":memory:")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	h := &ImportHandler{DB: sqlDB, Cfg: config.Config{H3Resolution: 8}}
	r := gin.New()
	as := func(uid string) gin.HandlerFunc { return func(c *gin.Context) { c.Set("user_id", uid); c.Next() } }
	r.POST("/imports", as("u1"), h.Create)
	r.PATCH("/own/:id", as("u1"), h.Review)
	r.PATCH("/admin/:id", as("adm"), h.Review)
	r.GET("/mine/cells", as("u1"), h.MineCells)

	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	fw, _ := w.CreateFormFile("file", "x.csv")
	fw.Write([]byte(importHead + "d1,A,0,6.66,-73.05,,,,x,2,,\nd2,B,0,6.66,-73.05,,,,x,,,\n"))
	w.Close()
	req := httptest.NewRequest("POST", "/imports", &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	var created map[string]any
	json.Unmarshal(rec.Body.Bytes(), &created)
	id := created["id"].(string)

	patch := func(path, status string) int {
		req := httptest.NewRequest("PATCH", path+"/"+id, bytes.NewBufferString(`{"status":"`+status+`"}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec.Code
	}
	cells := func() int {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest("GET", "/mine/cells", nil))
		var cs []importCell
		json.Unmarshal(rec.Body.Bytes(), &cs)
		if len(cs) == 1 && (cs[0].Clase != "buena" || cs[0].Registros != 2 || cs[0].Saltos != 2) {
			t.Fatalf("celda inesperada: %+v", cs[0])
		}
		return len(cs)
	}

	if cells() != 1 {
		t.Fatal("un lote pendiente debe verse en mis celdas pendientes")
	}
	if c := patch("/own", "approved"); c != http.StatusForbidden {
		t.Fatalf("autoaprobación: %d", c)
	}
	if c := patch("/admin", "revoked"); c != http.StatusConflict {
		t.Fatalf("revocar pending: %d", c)
	}
	if c := patch("/admin", "approved"); c != http.StatusOK {
		t.Fatalf("aprobar: %d", c)
	}
	if cells() != 0 {
		t.Fatal("aprobado ya no es pendiente (vive en cell_agg)")
	}
	if c := patch("/admin", "approved"); c != http.StatusConflict {
		t.Fatalf("doble aprobación: %d", c)
	}
	if c := patch("/admin", "revoked"); c != http.StatusOK {
		t.Fatalf("revocar: %d", c)
	}
	if cells() != 0 {
		t.Fatal("un lote revocado no es pendiente")
	}
	var n int
	sqlDB.QueryRow(`SELECT COUNT(*) FROM import_rows`).Scan(&n)
	if n != 2 {
		t.Fatalf("las filas no se deben borrar: %d", n)
	}
}

// Los registros CSV aprobados alimentan cell_agg junto con los reportes reales,
// respetan overrides y se retiran al revocar.
func TestImportFeedsCellAgg(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", ":memory:")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	ih := &ImportHandler{DB: sqlDB, Cfg: config.Config{H3Resolution: 8}}
	r := gin.New()
	as := func(uid string) gin.HandlerFunc { return func(c *gin.Context) { c.Set("user_id", uid); c.Next() } }
	r.POST("/imports", as("u1"), ih.Create)
	r.PATCH("/admin/:id", as("adm"), ih.Review)
	r.GET("/cells", (&CellHandler{DB: sqlDB}).List)

	upload := func(body string) string {
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		fw, _ := w.CreateFormFile("file", "x.csv")
		fw.Write([]byte(body))
		w.Close()
		req := httptest.NewRequest("POST", "/imports", &buf)
		req.Header.Set("Content-Type", w.FormDataContentType())
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		var out map[string]any
		json.Unmarshal(rec.Body.Bytes(), &out)
		return out["id"].(string)
	}
	review := func(id, status string) {
		req := httptest.NewRequest("PATCH", "/admin/"+id, bytes.NewBufferString(`{"status":"`+status+`"}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", status, rec.Code, rec.Body)
		}
	}
	cell := func() map[string]any {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest("GET", "/cells", nil))
		var cs []map[string]any
		json.Unmarshal(rec.Body.Bytes(), &cs)
		if len(cs) == 0 {
			return nil
		}
		return cs[0]
	}
	near := func(c map[string]any, want float64) {
		if c == nil {
			t.Fatal("la celda debería existir")
		}
		if g := c["score_pct"].(float64); g < want-0.01 || g > want+0.01 {
			t.Fatalf("score=%v want %v", g, want)
		}
	}

	// A: 2 saltos -> débil(1); B: sin dato -> buena(2).
	b1 := upload(importHead + "d1,A,0,6.66,-73.05,,,,x,2,,\nd2,B,0,6.66,-73.05,,,,x,,,\n")
	var h3 string
	sqlDB.QueryRow(`SELECT h3_index FROM import_rows LIMIT 1`).Scan(&h3)
	if cell() != nil {
		t.Fatal("un lote pendiente no crea celdas")
	}
	// reporte real excelente(3) ya aprobado en la misma celda
	sqlDB.Exec(`INSERT INTO reports (id,h3_index,h3_resolution,lat,lon,input_method,reporter_id,signal_quality,status)
		VALUES ('rep1',?,8,6.66,-73.05,'coords','u9','excelente','approved')`, h3)
	sqlDB.Exec(`INSERT INTO cell_agg (h3_index,score_pct,report_count,last_report_at,geom_wkt) VALUES (?,100,1,'2020-01-01 00:00:00','')`, h3)

	review(b1, "approved")
	c := cell()
	near(c, (3.0+1+2)/3/3*100) // (3+1+2) sobre 3 registros, en escala 0..3
	if c["report_count"].(float64) != 1 || c["import_records"].(float64) != 2 || c["import_saltos"].(float64) != 2 {
		t.Fatalf("conteos: %v", c)
	}

	review(b1, "revoked")
	c = cell()
	near(c, 100) // solo queda el reporte real
	if c["import_records"].(float64) != 0 {
		t.Fatal("revocado no debe aportar registros")
	}

	// override manual: gana sobre el promedio aunque entren registros CSV
	sqlDB.Exec(`INSERT INTO cell_overrides (h3_index,score_pct,updated_by,updated_at) VALUES (?,10,'adm',datetime('now'))`, h3)
	b2 := upload(importHead + "d3,C,0,6.66,-73.05,,,,x,0,,\n")
	review(b2, "approved")
	near(cell(), 10)

	// sin override ni reportes reales, revocar el último lote borra la celda
	sqlDB.Exec(`DELETE FROM cell_overrides`)
	sqlDB.Exec(`UPDATE reports SET status='rejected'`)
	review(b2, "revoked")
	if cell() != nil {
		t.Fatal("la celda debía desaparecer")
	}
	var n int
	sqlDB.QueryRow(`SELECT COUNT(*) FROM import_rows`).Scan(&n)
	if n != 3 {
		t.Fatalf("las filas no se deben borrar: %d", n)
	}
}

// Un JWT válido de un usuario que ya no existe (DB restaurada/reseteada) debe dar
// 401 (volver a ingresar), no un 500 genérico, y no dejar un lote a medias.
func TestImportStaleUploader(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", "file::memory:?_foreign_keys=on")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	h := &ImportHandler{DB: sqlDB, Cfg: config.Config{H3Resolution: 8}}
	r := gin.New()
	r.POST("/imports", func(c *gin.Context) { c.Set("user_id", "usuario-que-ya-no-existe"); h.Create(c) })

	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	fw, _ := w.CreateFormFile("file", "x.csv")
	fw.Write([]byte(importHead + "d1,A,0,6.66,-73.05,,,,x,2,,\n"))
	w.Close()
	req := httptest.NewRequest("POST", "/imports", &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("code=%d %s", rec.Code, rec.Body)
	}
	var n int
	sqlDB.QueryRow(`SELECT COUNT(*) FROM import_batches`).Scan(&n)
	if n != 0 {
		t.Fatal("no debe quedar un lote a medias")
	}
}
