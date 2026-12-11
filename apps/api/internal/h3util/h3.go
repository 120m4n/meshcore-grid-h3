package h3util

import (
	"errors"
	"fmt"
	"math"
	"strings"

	olc "github.com/google/open-location-code/go"
	"github.com/uber/h3-go/v4"
)

// ErrInvalidInput se retorna cuando no se pudo resolver lat/lon a partir
// de las entradas del usuario (ni coords ni plus code válidos).
var ErrInvalidInput = errors.New("se requiere lat/lon válidos o un plus code válido")

// ErrOutOfRange: coordenadas no finitas o fuera del rectángulo de Colombia.
var ErrOutOfRange = errors.New("coordenadas fuera de Colombia o inválidas (lat -5..14, lon -82..-66; ¿falta el punto decimal?)")

// Rectángulo holgado de Colombia (igual a COLOMBIA_BOUNDS del frontend, mapBounds.ts).
// Una coordenada fuera de él casi siempre es un error de captura (p.ej. lon
// 732842049 por perder el punto decimal de -73.2842049), no un reporte real.
const (
	ColombiaMinLat, ColombiaMaxLat = -5.0, 14.0
	ColombiaMinLon, ColombiaMaxLon = -82.0, -66.0
)

// InColombia dice si (lat, lon) es finita y cae dentro del rectángulo de Colombia.
func InColombia(lat, lon float64) bool {
	if math.IsNaN(lat) || math.IsInf(lat, 0) || math.IsNaN(lon) || math.IsInf(lon, 0) {
		return false
	}
	return lat >= ColombiaMinLat && lat <= ColombiaMaxLat && lon >= ColombiaMinLon && lon <= ColombiaMaxLon
}

// ResolveLatLon determina las coordenadas finales a partir de las dos
// formas de entrada soportadas por el formulario de reporte. Tanto las
// coords como el punto de un plus code se validan contra Colombia
// (InColombia): el cliente nunca es confiable y un plus code también
// puede decodificar a cualquier lugar del mundo.
func ResolveLatLon(lat, lon *float64, plusCode *string) (float64, float64, error) {
	if lat != nil && lon != nil {
		if !InColombia(*lat, *lon) {
			return 0, 0, ErrOutOfRange
		}
		return *lat, *lon, nil
	}
	if plusCode != nil && *plusCode != "" {
		area, err := olc.Decode(*plusCode)
		if err != nil {
			return 0, 0, err
		}
		lat, lng := area.Center()
		if !InColombia(lat, lng) {
			return 0, 0, ErrOutOfRange
		}
		return lat, lng, nil
	}
	return 0, 0, ErrInvalidInput
}

// CellFromLatLon calcula el índice H3 (string) para una coordenada dada,
// a la resolución configurada del sistema.
func CellFromLatLon(lat, lon float64, resolution int) string {
	cell := h3.LatLngToCell(h3.LatLng{Lat: lat, Lng: lon}, resolution)
	return cell.String()
}

// CellBoundary retorna los vértices del hexágono (lat,lon) para uso interno.
func CellBoundary(h3Index string) ([][2]float64, error) {
	cell := h3.Cell(h3.IndexFromString(h3Index))
	if !cell.IsValid() {
		return nil, fmt.Errorf("índice H3 inválido: %s", h3Index)
	}
	boundary := cell.Boundary()
	points := make([][2]float64, 0, len(boundary))
	for _, v := range boundary {
		points = append(points, [2]float64{v.Lat, v.Lng})
	}
	return points, nil
}

// CellPlusCode calcula el plus code (nivel 10, ~13m) del centro
// geográfico de una celda H3 — no depende de ningún reporte real, es
// puro y determinístico a partir del h3_index. Se usa como columna
// "plus code" de cell_agg (más fácil de recordar/buscar que el
// h3_index) en vez del plus code de un reporte específico, porque una
// celda puede tener múltiples reportes en distintas ubicaciones (ver
// CellHandler.Origins) y no hay un origen "canónico" entre ellos.
func CellPlusCode(h3Index string) (string, error) {
	cell := h3.Cell(h3.IndexFromString(h3Index))
	if !cell.IsValid() {
		return "", fmt.Errorf("índice H3 inválido: %s", h3Index)
	}
	center := cell.LatLng()
	return olc.Encode(center.Lat, center.Lng, 10), nil
}

// CellBoundaryWKT retorna el polígono del hexágono en formato WKT
// (SRID 4326 implícito), almacenado como texto plano en cell_agg.geom_wkt
// y usado solo si alguien exporta a QGIS (ver AdminHandler.ExportCSV).
func CellBoundaryWKT(h3Index string) (string, error) {
	points, err := CellBoundary(h3Index)
	if err != nil {
		return "", err
	}
	coords := make([]string, 0, len(points)+1)
	for _, p := range points {
		// WKT es lon lat (x y), h3-go retorna Lat,Lng
		coords = append(coords, fmt.Sprintf("%f %f", p[1], p[0]))
	}
	// cerrar el anillo repitiendo el primer punto
	if len(coords) > 0 {
		coords = append(coords, coords[0])
	}
	return fmt.Sprintf("POLYGON((%s))", strings.Join(coords, ", ")), nil
}
