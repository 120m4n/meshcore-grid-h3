package handlers

import (
	"log"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// respondError centraliza el formato de error de la API ({"error": "..."})
// — antes repetido inline en cada handler (c.JSON(status, gin.H{"error": msg})),
// un solo lugar si el formato de error cambia (p.ej. agregar un código interno).
func respondError(c *gin.Context, status int, message string) {
	c.JSON(status, gin.H{"error": message})
}

// respondSaveError responde a un fallo de escritura y deja la causa en el log.
// Una violación de FK (p.ej. reporter_id/uploader_id de un JWT firmado válido
// pero de un usuario que ya no existe en esta base, tras restaurar/resetear la
// DB) es una sesión inválida (401), no un error del servidor (500).
func respondSaveError(c *gin.Context, err error, message string) {
	log.Printf("%s: %v", message, err)
	if strings.Contains(err.Error(), "FOREIGN KEY") {
		respondError(c, http.StatusUnauthorized, "sesión inválida: cierra sesión y vuelve a ingresar")
		return
	}
	respondError(c, http.StatusInternalServerError, message)
}
