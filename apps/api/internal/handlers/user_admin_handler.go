package handlers

import (
	"crypto/rand"
	"database/sql"
	"math/big"
	"net/http"

	"github.com/gin-gonic/gin"

	"meshcore-map/api/internal/auth"
)

type UserAdminHandler struct {
	DB *sql.DB
}

type adminUser struct {
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
	CreatedAt   string `json:"created_at"`
	Reports     int    `json:"reports"`
	Mine        bool   `json:"mine"` // es el admin que consulta: no puede cambiarse su propio rol
}

// List: GET /admin/users — nunca devuelve password_hash.
func (h *UserAdminHandler) List(c *gin.Context) {
	me, _ := c.Get("user_id")
	rows, err := h.DB.Query(`
		SELECT u.id, u.email, u.display_name, u.role, u.created_at,
		       (SELECT COUNT(*) FROM reports r WHERE r.reporter_id = u.id)
		FROM users u ORDER BY (u.role = 'admin') DESC, u.created_at`)
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo consultar los usuarios")
		return
	}
	defer rows.Close()
	out := []adminUser{}
	for rows.Next() {
		var u adminUser
		if err := rows.Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &u.CreatedAt, &u.Reports); err != nil {
			continue
		}
		u.Mine = u.ID == me
		out = append(out, u)
	}
	c.JSON(http.StatusOK, out)
}

type setRoleInput struct {
	Role string `json:"role" binding:"required,oneof=user admin"`
}

// SetRole: PATCH /admin/users/:id/role — promueve a admin o devuelve a user, con auditoría.
// Un admin no cambia su propio rol (evita quedarse sin admins por accidente). El JWT lleva el rol:
// el cambio vale para la sesión del afectado cuando vuelve a iniciar sesión.
func (h *UserAdminHandler) SetRole(c *gin.Context) {
	var in setRoleInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, http.StatusBadRequest, "rol inválido (user|admin)")
		return
	}
	id := c.Param("id")
	me, _ := c.Get("user_id")
	if id == me {
		respondError(c, http.StatusForbidden, "no puedes cambiar tu propio rol; pídeselo a otro admin")
		return
	}
	tx, err := h.DB.Begin()
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo actualizar el rol")
		return
	}
	defer tx.Rollback()
	var old string
	if err := tx.QueryRow(`SELECT role FROM users WHERE id = ?`, id).Scan(&old); err != nil {
		respondError(c, http.StatusNotFound, "usuario no encontrado")
		return
	}
	if old == in.Role {
		c.JSON(http.StatusOK, gin.H{"id": id, "role": old, "changed": false})
		return
	}
	if _, err := tx.Exec(`UPDATE users SET role = ? WHERE id = ?`, in.Role, id); err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo actualizar el rol")
		return
	}
	if _, err := tx.Exec(`INSERT INTO user_role_changes (user_id, old_role, new_role, changed_by) VALUES (?,?,?,?)`,
		id, old, in.Role, me); err != nil {
		respondSaveError(c, err, "no se pudo registrar el cambio de rol")
		return
	}
	if err := tx.Commit(); err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo actualizar el rol")
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id, "role": in.Role, "changed": true})
}

// Sin caracteres ambiguos (0/O, 1/l/I) para que se pueda dictar o copiar sin errores.
const tempPwdAlphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func newTempPassword() (string, error) {
	b := make([]byte, 12)
	for i := range b {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(tempPwdAlphabet))))
		if err != nil {
			return "", err
		}
		b[i] = tempPwdAlphabet[n.Int64()]
	}
	return string(b), nil
}

// ResetPassword: POST /admin/users/:id/password — genera una contraseña temporal y la devuelve UNA vez.
// El admin se la entrega al usuario. No sirve para uno mismo (no hay flujo de cambio propio todavía:
// otro admin puede resetearla). Las sesiones ya abiertas siguen valiendo hasta que expire su JWT.
func (h *UserAdminHandler) ResetPassword(c *gin.Context) {
	id := c.Param("id")
	me, _ := c.Get("user_id")
	if id == me {
		respondError(c, http.StatusForbidden, "no puedes resetear tu propia contraseña; pídeselo a otro admin")
		return
	}
	pwd, err := newTempPassword()
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo generar la contraseña")
		return
	}
	hash, err := auth.HashPassword(pwd)
	if err != nil {
		respondError(c, http.StatusInternalServerError, "no se pudo generar la contraseña")
		return
	}
	res, err := h.DB.Exec(`UPDATE users SET password_hash = ? WHERE id = ?`, hash, id)
	if err != nil {
		respondSaveError(c, err, "no se pudo cambiar la contraseña")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		respondError(c, http.StatusNotFound, "usuario no encontrado")
		return
	}
	c.JSON(http.StatusOK, gin.H{"id": id, "password": pwd})
}
