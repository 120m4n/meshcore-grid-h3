package handlers

import (
	"bytes"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"meshcore-map/api/internal/auth"
	"meshcore-map/api/internal/db"
)

func TestUserAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", ":memory:")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	for _, u := range [][3]string{{"a1", "a1@x.test", "admin"}, {"u1", "u1@x.test", "user"}} {
		if _, err := sqlDB.Exec(`INSERT INTO users (id,email,password_hash,display_name,role) VALUES (?,?,?,?,?)`, u[0], u[1], "HASH-SECRETO", u[0], u[2]); err != nil {
			t.Fatal(err)
		}
	}
	h := &UserAdminHandler{DB: sqlDB}
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("user_id", "a1") })
	r.GET("/users", h.List)
	r.PATCH("/users/:id/role", h.SetRole)
	r.POST("/users/:id/password", h.ResetPassword)
	do := func(method, path, body string) (int, string) {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}

	code, body := do("GET", "/users", "")
	if code != 200 || !strings.Contains(body, "u1@x.test") || strings.Contains(body, "HASH-SECRETO") || !strings.Contains(body, `"mine":true`) {
		t.Fatalf("list: %d %s", code, body)
	}
	if code, _ := do("PATCH", "/users/a1/role", `{"role":"user"}`); code != http.StatusForbidden {
		t.Fatalf("no debe cambiarse el propio rol: %d", code)
	}
	if code, _ := do("PATCH", "/users/nadie/role", `{"role":"admin"}`); code != http.StatusNotFound {
		t.Fatalf("inexistente: %d", code)
	}
	if code, _ := do("PATCH", "/users/u1/role", `{"role":"root"}`); code != http.StatusBadRequest {
		t.Fatalf("rol inválido: %d", code)
	}
	if code, body := do("PATCH", "/users/u1/role", `{"role":"admin"}`); code != 200 || !strings.Contains(body, `"changed":true`) {
		t.Fatalf("promover: %d %s", code, body)
	}
	var role, by string
	sqlDB.QueryRow(`SELECT role FROM users WHERE id='u1'`).Scan(&role)
	sqlDB.QueryRow(`SELECT changed_by FROM user_role_changes WHERE user_id='u1' AND new_role='admin'`).Scan(&by)
	if role != "admin" || by != "a1" {
		t.Fatalf("rol=%s auditoría por=%q", role, by)
	}
	if code, body := do("PATCH", "/users/u1/role", `{"role":"admin"}`); code != 200 || !strings.Contains(body, `"changed":false`) {
		t.Fatalf("idempotente: %d %s", code, body)
	}
	if code, _ := do("PATCH", "/users/u1/role", `{"role":"user"}`); code != 200 {
		t.Fatalf("degradar: %d", code)
	}

	// reseteo de contraseña
	if code, _ := do("POST", "/users/a1/password", ""); code != http.StatusForbidden {
		t.Fatalf("no debe resetearse la propia: %d", code)
	}
	if code, _ := do("POST", "/users/nadie/password", ""); code != http.StatusNotFound {
		t.Fatalf("inexistente: %d", code)
	}
	code, body = do("POST", "/users/u1/password", "")
	if code != 200 {
		t.Fatalf("reset: %d %s", code, body)
	}
	var pwd, hash string
	pwd = body[strings.Index(body, `"password":"`)+len(`"password":"`):]
	pwd = pwd[:strings.Index(pwd, `"`)]
	sqlDB.QueryRow(`SELECT password_hash FROM users WHERE id='u1'`).Scan(&hash)
	if len(pwd) != 12 || !auth.CheckPassword(hash, pwd) {
		t.Fatalf("la contraseña devuelta no coincide con el hash guardado: %q", pwd)
	}
}
