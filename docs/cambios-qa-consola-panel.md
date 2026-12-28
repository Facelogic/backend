# Cambios del backend tras la QA de la consola y del panel (23/12/2026)

| # | Tema | Estado | ¿Cambia el contrato? |
|---|---|---|---|
| 1 | Turno con personal eliminado no se puede borrar | Corregido | No |
| 2 | El resumen de usuarios no coincide con la lista | Corregido | No (cambian las cifras) |
| 3 | `GET /api/reports/preview` | Creado | Endpoint nuevo |
| 3 | Descarga del Excel | **Pendiente** | Por definir |

No hay migraciones.

## 1. `DELETE /api/shifts/:id`

- Solo bloquea el **personal activo**: 409 `No se puede eliminar: el turno tiene N miembro(s) activo(s) del personal asignado(s)`.
- El personal eliminado que tenía el turno queda sin turno (`shiftId = null`), en la misma transacción.
- Sin cambios: un turno con asistencias registradas no se puede borrar (409), aunque sean de personal eliminado.

## 2. `GET /api/dashboard/user-summary`

Cuenta las mismas cuentas que `GET /api/user` sin filtros: sin SUPERADMIN, GUARDIAN ni STAFF, y solo de colegios
activos. Las dos rutas comparten ahora la misma condición en el código.

## 3. `GET /api/reports/preview`

Roles: APP_ADMIN y DOOR_STAFF (usan su colegio) y SUPERADMIN (debe enviar `?schoolId=`). Responde
`{ "status": true, "data": ReportPreview }`, con el modelo de `report-gateway.ts`.

| Parámetro | Valores | Notas |
|---|---|---|
| `data` | `asistencia` (por defecto), `recojos` | |
| `period` | `hoy`, `semana`, `mes-actual` (por defecto), `mes`, `rango` | `semana` empieza el lunes |
| `month`, `year` | 1–12, 2000–2100 | Obligatorios con `mes`; se ignoran con los demás |
| `from`, `to` | YYYY-MM-DD, ambos incluidos | Obligatorios con `rango`; si llegan invertidos, se ordenan |
| `area`, `shiftId` | Texto exacto, uuid | Solo `asistencia`; vacíos = todos |

Un valor inválido responde 400.

- `rows`: las primeras 5 filas, de la más antigua a la más reciente.
- `shiftId` filtra por el **turno con el que se registró la asistencia**, no por el que la persona tiene hoy.
- La asistencia incluye al personal eliminado.
- Los días hábiles son de lunes a viernes; no se descuentan feriados.
- `downloads` queda vacío mientras no exista la descarga.

Diferencias con el mock del panel: la columna "DNI" se llama **"Documento"** (puede ser un pasaporte), el alumno
aparece como "Apellidos, Nombres" y el grado incluye el nivel ("5.° B Primaria"), igual que en "Sin recoger".

**Panel:** la ruta es `/api/reports/preview`, no `/school/reports/preview`.

### Descarga del Excel: por definir juntos

- ¿El backend genera el `.xlsx`, o devuelve las filas y el panel arma el archivo, como en los `/export` actuales?
- ¿Qué columnas llevan las hojas "Resumen por persona / alumno" e "Indicadores"?
- ¿Hay un límite de periodo?
