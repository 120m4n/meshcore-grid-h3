package handlers

import (
	"bytes"
	"database/sql"
	"net/http"
	"net/http/httptest"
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
