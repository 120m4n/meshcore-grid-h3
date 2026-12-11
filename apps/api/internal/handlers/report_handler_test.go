package handlers

import (
	"bytes"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	_ "github.com/mattn/go-sqlite3"

	"meshcore-map/api/internal/config"
	"meshcore-map/api/internal/db"
)

// Un JWT válido de un usuario que ya no existe (DB restaurada/reseteada) debe dar
// 401 (volver a ingresar), no un 500 genérico, y no dejar el reporte guardado.
func TestReportStaleReporter(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", "file::memory:?_foreign_keys=on")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	h := &ReportHandler{DB: sqlDB, Cfg: config.Config{H3Resolution: 8}}
	r := gin.New()
	r.POST("/reports", func(c *gin.Context) { c.Set("user_id", "usuario-que-ya-no-existe"); h.Create(c) })

	req := httptest.NewRequest("POST", "/reports",
		bytes.NewBufferString(`{"lat":6.66,"lon":-73.05,"signal_quality":"buena"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("code=%d %s", rec.Code, rec.Body)
	}
	var n int
	sqlDB.QueryRow(`SELECT COUNT(*) FROM reports`).Scan(&n)
	if n != 0 {
		t.Fatal("no debe quedar un reporte")
	}
}

// POST /reports rechaza coordenadas corruptas con 400 y un mensaje útil, y no guarda nada.
func TestReportRejectsCorruptCoordinates(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", ":memory:")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	h := &ReportHandler{DB: sqlDB, Cfg: config.Config{H3Resolution: 8}}
	r := gin.New()
	r.POST("/reports", func(c *gin.Context) { c.Set("user_id", "u1"); h.Create(c) })

	for _, body := range []string{
		`{"lat":6.7689832,"lon":732842049.0,"signal_quality":"buena"}`, // el caso real
		`{"lat":0,"lon":0,"signal_quality":"buena"}`,
		`{"lat":40.4,"lon":-3.7,"signal_quality":"buena"}`,
		`{"plus_code":"8FVC9G8F+6W","signal_quality":"buena"}`,
	} {
		req := httptest.NewRequest("POST", "/reports", bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "Colombia") {
			t.Errorf("%s → %d %s", body, rec.Code, rec.Body)
		}
	}
	var n int
	sqlDB.QueryRow(`SELECT COUNT(*) FROM reports`).Scan(&n)
	if n != 0 {
		t.Fatalf("no debe guardarse nada: %d", n)
	}
}

// Un INSERT directo (script, SQL a mano) que se salta la API también falla por el trigger 0008,
// y las filas existentes con coordenadas viejas no se tocan.
func TestDBGuardRejectsOutOfRangeInsert(t *testing.T) {
	sqlDB, _ := sql.Open("sqlite3", ":memory:")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	ins := `INSERT INTO reports (id,h3_index,h3_resolution,lat,lon,input_method,reporter_id,signal_quality,status)
		VALUES (?,'x',8,?,?,'coords','u','buena','approved')`
	if _, err := sqlDB.Exec(ins, "ok", 6.7, -73.28); err != nil {
		t.Fatalf("una fila válida debe entrar: %v", err)
	}
	for _, c := range [][2]float64{{6.7, 732842049.0}, {91, -73}, {6.7, -181}} {
		if _, err := sqlDB.Exec(ins, "bad", c[0], c[1]); err == nil || !strings.Contains(err.Error(), "fuera de rango") {
			t.Errorf("%v debía abortar por el trigger: %v", c, err)
		}
	}
	// UPDATE de una fila ya existente no lo bloquea el trigger (solo BEFORE INSERT)
	if _, err := sqlDB.Exec(`UPDATE reports SET status='rejected' WHERE id='ok'`); err != nil {
		t.Fatalf("update no debe bloquearse: %v", err)
	}
	if _, err := sqlDB.Exec(`INSERT INTO import_rows (batch_id,remitente,fecha_hora,lat,lon,saltos,h3_index) VALUES ('b','r','f',6.7,732842049.0,1,'x')`); err == nil {
		t.Error("import_rows también debe rechazar lon fuera de rango")
	}
}
