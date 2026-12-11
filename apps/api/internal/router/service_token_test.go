package router

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"meshcore-map/api/internal/auth"
	"meshcore-map/api/internal/config"
	"meshcore-map/api/internal/db"
)

func TestServiceToken(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sqlDB, _ := sql.Open("sqlite3", ":memory:")
	sqlDB.SetMaxOpenConns(1)
	if err := db.Migrate(sqlDB); err != nil {
		t.Fatal(err)
	}
	sqlDB.Exec(`INSERT INTO users (id,email,password_hash,display_name,role) VALUES ('a1','a@x.test','h','a','admin')`)
	cfg := config.Config{JWTSecret: "s", H3Resolution: 8, WebOrigin: "*",
		GeneralRateLimitPerHour: 10000, GeneralRateLimitBurst: 1000,
		AuthRateLimitPerHour: 10000, AuthRateLimitBurst: 1000,
		SimulationsRateLimitPerHour: 10000, SimulationsRateLimitBurst: 1000}
	r := New(sqlDB, cfg)
	adminJWT, _ := auth.IssueToken("s", "a1", "admin")

	do := func(method, path, bearer, body string) (int, string) {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}
	report := `{"lat":7.12,"lon":-73.13,"signal_quality":"buena"}`

	if code, _ := do("POST", "/api/v1/admin/service-tokens", "", `{"name":"x"}`); code != 401 {
		t.Fatalf("crear sin sesión: %d", code)
	}
	code, body := do("POST", "/api/v1/admin/service-tokens", adminJWT, `{"name":"detector malla"}`)
	if code != 201 {
		t.Fatalf("crear: %d %s", code, body)
	}
	var created struct{ ID, Token string }
	json.Unmarshal([]byte(body), &created)
	if !strings.HasPrefix(created.Token, "mcs_") || len(created.Token) < 40 {
		t.Fatalf("token raro: %q", created.Token)
	}

	if code, body := do("POST", "/api/v1/reports", created.Token, report); code != 201 {
		t.Fatalf("reporte con token de servicio: %d %s", code, body)
	}
	var st, rep string
	sqlDB.QueryRow(`SELECT r.status, u.display_name FROM reports r JOIN users u ON u.id=r.reporter_id`).Scan(&st, &rep)
	if st != "pending" || rep != "detector malla" {
		t.Fatalf("el reporte debe quedar pendiente y atribuido al bot: %s %s", st, rep)
	}
	var lastUsed sql.NullString
	sqlDB.QueryRow(`SELECT last_used_at FROM service_tokens`).Scan(&lastUsed)
	if !lastUsed.Valid {
		t.Fatal("last_used_at no se registró")
	}

	// alcance: solo POST /reports
	for _, p := range [][2]string{{"GET", "/api/v1/me"}, {"GET", "/api/v1/admin/users"}, {"POST", "/api/v1/admin/service-tokens"}, {"POST", "/api/v1/imports"}} {
		if code, _ := do(p[0], p[1], created.Token, `{"name":"zz"}`); code != 401 {
			t.Fatalf("%s %s con token de servicio debe dar 401, dio %d", p[0], p[1], code)
		}
	}
	if code, _ := do("POST", "/api/v1/reports", "mcs_inventado", report); code != 401 {
		t.Fatalf("token inventado: %d", code)
	}
	if code, _ := do("POST", "/api/v1/reports", adminJWT, report); code != 201 {
		t.Fatalf("el JWT de usuario debe seguir funcionando: %d", code)
	}

	// el listado no filtra el token ni su hash
	code, body = do("GET", "/api/v1/admin/service-tokens", adminJWT, "")
	if code != 200 || !strings.Contains(body, "detector malla") || strings.Contains(body, created.Token) || strings.Contains(body, "token_hash") {
		t.Fatalf("list: %d %s", code, body)
	}

	// revocar: efecto inmediato e idempotente
	if code, _ := do("DELETE", "/api/v1/admin/service-tokens/"+created.ID, adminJWT, ""); code != 200 {
		t.Fatalf("revocar: %d", code)
	}
	if code, _ := do("DELETE", "/api/v1/admin/service-tokens/"+created.ID, adminJWT, ""); code != 200 {
		t.Fatalf("revocar dos veces: %d", code)
	}
	if code, _ := do("DELETE", "/api/v1/admin/service-tokens/nadie", adminJWT, ""); code != 404 {
		t.Fatalf("revocar inexistente: %d", code)
	}
	if code, _ := do("POST", "/api/v1/reports", created.Token, report); code != 401 {
		t.Fatalf("token revocado debe dar 401: %d", code)
	}
}
