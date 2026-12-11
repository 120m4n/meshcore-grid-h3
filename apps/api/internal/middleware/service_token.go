package middleware

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// ServiceTokenPrefix distingue un token de servicio de un JWT.
const ServiceTokenPrefix = "mcs_"

func HashServiceToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// RequireUserOrService acepta un JWT de usuario o un token de servicio. Los tokens de servicio
// solo se aceptan en las rutas donde se use este middleware (hoy: POST /reports) y siempre
// actúan con rol "user" — nunca llegan a /admin aunque su usuario se promoviera.
func RequireUserOrService(secret string, db *sql.DB) gin.HandlerFunc {
	jwtAuth := RequireAuth(secret)
	return func(c *gin.Context) {
		token := strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer ")
		if !strings.HasPrefix(token, ServiceTokenPrefix) {
			jwtAuth(c)
			return
		}
		var id, userID string
		err := db.QueryRow(
			`SELECT id, user_id FROM service_tokens WHERE token_hash = ? AND revoked_at IS NULL`,
			HashServiceToken(token)).Scan(&id, &userID)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "token de servicio inválido o revocado"})
			return
		}
		// best-effort, como mucho una escritura por minuto y token
		_, _ = db.Exec(`UPDATE service_tokens SET last_used_at = datetime('now')
			WHERE id = ? AND (last_used_at IS NULL OR last_used_at < datetime('now','-1 minute'))`, id)
		c.Set("user_id", userID)
		c.Set("role", "user")
		c.Next()
	}
}
