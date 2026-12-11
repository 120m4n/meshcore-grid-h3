-- 0008: red de seguridad en la base. La API ya valida contra Colombia (h3util.ResolveLatLon),
-- pero un script o un INSERT directo se salta la API (así entraron reportes con lon
-- 732842049.0 = -73.2842049 sin punto decimal). Estos triggers rechazan lo que no cabe en
-- el globo (±90/±180). Solo BEFORE INSERT: no tocan filas existentes ni sus UPDATE.
-- Aditivo e idempotente (CREATE TRIGGER IF NOT EXISTS).
CREATE TRIGGER IF NOT EXISTS reports_coord_range_guard
BEFORE INSERT ON reports
WHEN NEW.lat IS NULL OR NEW.lon IS NULL OR NEW.lat NOT BETWEEN -90 AND 90 OR NEW.lon NOT BETWEEN -180 AND 180
BEGIN
    SELECT RAISE(ABORT, 'coordenadas fuera de rango (lat ±90, lon ±180)');
END;

CREATE TRIGGER IF NOT EXISTS import_rows_coord_range_guard
BEFORE INSERT ON import_rows
WHEN NEW.lat IS NULL OR NEW.lon IS NULL OR NEW.lat NOT BETWEEN -90 AND 90 OR NEW.lon NOT BETWEEN -180 AND 180
BEGIN
    SELECT RAISE(ABORT, 'coordenadas fuera de rango (lat ±90, lon ±180)');
END;
