package handlers

import (
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"meshcore-map/api/internal/auth"
	"meshcore-map/api/internal/middleware"
)

type ServiceTokenHandler struct {
	DB *sql.DB
}

type serviceToken struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	UserEmail  string  `json:"user_email"`
	CreatedAt  string  `json:"created_at"`
	LastUsedAt *string `json:"last_used_at"`
	RevokedAt  *string `json:"revoked_at"`
	Reports    int     `json:"reports"`
}

type createServiceTokenInput struct {
	Name string `json:"name" binding:"required,min=2,max=60"`
}

func randomString(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// Create: POST /admin/service-tokens {name} — crea un usuario "bot" (sin contraseña utilizable)
// y un token. El token en claro solo se devuelve en esta respuesta.
func (h *ServiceTokenHandler) Create(c *gin.Context) {
	var in createServiceTokenInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, http.StatusBadRequest, "nombre requerido (2 a 60 caracteres)")
		return
	}
	name := strings.TrimSpace(in.Name)
	secret, err := randomString(32)
	unusable, err2 := randomString(32)
	if err != nil || err2 != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo generar el token")
		return
	}
	token := middleware.ServiceTokenPrefix + secret
	pwdHash, err := auth.HashPassword(unusable)
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo generar el token")
		return
	}
	adminID, _ := c.Get("user_id")
	userID, tokenID := uuid.NewString(), uuid.NewString()
	tx, err := h.DB.Begin()
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo crear el token")
		return
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`INSERT INTO users (id, email, password_hash, display_name, role) VALUES (?,?,?,?,'user')`,
		userID, "bot-"+userID[:8]+"@service.invalid", pwdHash, name); err != nil {
		respondSaveError(c, err, "no se pudo crear el usuario del token")
		return
	}
	if _, err := tx.Exec(`INSERT INTO service_tokens (id, name, token_hash, user_id, created_by) VALUES (?,?,?,?,?)`,
		tokenID, name, middleware.HashServiceToken(token), userID, adminID); err != nil {
		respondSaveError(c, err, "no se pudo crear el token")
		return
	}
	if err := tx.Commit(); err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo crear el token")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": tokenID, "name": name, "token": token})
}

// List: GET /admin/service-tokens — nunca devuelve el token ni su hash.
func (h *ServiceTokenHandler) List(c *gin.Context) {
	rows, err := h.DB.Query(`
		SELECT t.id, t.name, u.email, t.created_at, t.last_used_at, t.revoked_at,
		       (SELECT COUNT(*) FROM reports r WHERE r.reporter_id = t.user_id)
		FROM service_tokens t JOIN users u ON u.id = t.user_id
		ORDER BY t.created_at DESC`)
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo consultar los tokens")
		return
	}
	defer rows.Close()
	out := []serviceToken{}
	for rows.Next() {
		var t serviceToken
		if err := rows.Scan(&t.ID, &t.Name, &t.UserEmail, &t.CreatedAt, &t.LastUsedAt, &t.RevokedAt, &t.Reports); err != nil {
			continue
		}
		out = append(out, t)
	}
	c.JSON(http.StatusOK, out)
}

// Revoke: DELETE /admin/service-tokens/:id — deja de funcionar al instante (se consulta en cada
// petición). Los reportes ya enviados se conservan. Idempotente.
func (h *ServiceTokenHandler) Revoke(c *gin.Context) {
	res, err := h.DB.Exec(`UPDATE service_tokens SET revoked_at = COALESCE(revoked_at, datetime('now')) WHERE id = ?`, c.Param("id"))
	if err != nil {
		respondSaveError(c, err, "no se pudo revocar el token")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		respondError(c, http.StatusNotFound, "token no encontrado")
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": c.Param("id"), "revoked": true})
}
