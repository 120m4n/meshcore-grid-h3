package router

import (
	"database/sql"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"

	"meshcore-map/api/internal/config"
	"meshcore-map/api/internal/handlers"
	"meshcore-map/api/internal/middleware"
	"meshcore-map/api/internal/terrain/los"
)

func New(db *sql.DB, cfg config.Config) *gin.Engine {
	r := gin.Default()

	corsCfg := cors.Config{
		AllowMethods: []string{"GET", "POST", "PATCH", "DELETE", "OPTIONS"},
		AllowHeaders: []string{"Origin", "Content-Type", "Authorization"},
		MaxAge:       12 * time.Hour,
	}
	if cfg.WebOrigin == "*" {
		corsCfg.AllowAllOrigins = true // escape hatch explícito, ver config.WebOrigin
	} else {
		corsCfg.AllowOrigins = []string{cfg.WebOrigin}
	}
	r.Use(cors.New(corsCfg))

	// Techo general por IP sobre toda la API pública — no es un límite
	// pensado para molestar uso normal (el mapa ya tiene su propio TTL
	// de 45min en el frontend), es un freno a scraping/DDoS básico.
	r.Use(middleware.RateLimit(middleware.PerHour(cfg.GeneralRateLimitPerHour), cfg.GeneralRateLimitBurst))

	// Límite más estricto específico para los endpoints de auth/registro
	// — son los que más importa frenar contra abuso automatizado.
	authRateLimit := middleware.RateLimit(middleware.PerHour(cfg.AuthRateLimitPerHour), cfg.AuthRateLimitBurst)

	authH := &handlers.AuthHandler{DB: db, Cfg: cfg}
	reportH := &handlers.ReportHandler{DB: db, Cfg: cfg}
	cellH := &handlers.CellHandler{DB: db}
	adminH := &handlers.AdminHandler{DB: db}
	userAdminH := &handlers.UserAdminHandler{DB: db}
	serviceTokenH := &handlers.ServiceTokenHandler{DB: db}
	inviteH := &handlers.InviteHandler{DB: db}
	importH := &handlers.ImportHandler{DB: db, Cfg: cfg}
	simH := &handlers.SimulationHandler{
		Elevation:      los.NewHTTPElevationProvider(cfg.DemAPIURL, cfg.DemMaxRequestsPerSec),
		DemSourceLabel: cfg.DemSourceLabel,
		DemResolutionM: cfg.DemResolutionM,
	}

	v1 := r.Group("/api/v1")
	{
		v1.POST("/auth/register", authRateLimit, authH.Register)
		v1.POST("/auth/login", authRateLimit, authH.Login)
		v1.POST("/auth/invite-codes/validate", authRateLimit, inviteH.Validate)
		v1.GET("/cells", cellH.List)
		v1.GET("/cells/:h3_index/origins", cellH.Origins)

		// Único endpoint que acepta también tokens de servicio (sistemas externos).
		v1.POST("/reports", middleware.RequireUserOrService(cfg.JWTSecret, db), reportH.Create)

		authed := v1.Group("")
		authed.Use(middleware.RequireAuth(cfg.JWTSecret))
		{
			authed.GET("/me", authH.Me)
			authed.POST("/imports", importH.Create)
			authed.GET("/imports/mine", importH.Mine)
			authed.GET("/imports/mine/cells", importH.MineCells)

			admin := authed.Group("/admin")
			admin.Use(middleware.RequireAdmin())
			{
				admin.GET("/reports", adminH.ListReports)
				admin.PATCH("/reports/:id", adminH.ReviewReport)
				admin.GET("/export.csv", adminH.ExportCSV)
				admin.GET("/imports", importH.AdminList)
				admin.PATCH("/imports/:id", importH.Review)
				admin.GET("/imports/:id/cells", importH.AdminBatchCells)
				admin.DELETE("/cells/:h3_index", adminH.DeleteCell)
				admin.PATCH("/cells/:h3_index/score", adminH.UpdateCellScore)
				admin.DELETE("/cells/:h3_index/score", adminH.RevertCellScore)
				admin.GET("/users", userAdminH.List)
				admin.PATCH("/users/:id/role", userAdminH.SetRole)
				admin.POST("/users/:id/password", userAdminH.ResetPassword)
				admin.GET("/service-tokens", serviceTokenH.List)
				admin.POST("/service-tokens", serviceTokenH.Create)
				admin.DELETE("/service-tokens/:id", serviceTokenH.Revoke)
				admin.POST("/invite-codes", inviteH.Generate)
				admin.GET("/invite-codes", inviteH.List)
				admin.POST("/simulations/radial", middleware.RateLimit(middleware.PerHour(cfg.SimulationsRateLimitPerHour), cfg.SimulationsRateLimitBurst), simH.Radial)
			}
		}
	}

	r.GET("/health", func(c *gin.Context) {
		c.JSON(200, gin.H{"status": "ok"})
	})

	return r
}
