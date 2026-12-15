# Importación de alumnos (`plantilla-alumnos.xlsx`)

`POST /api/students/bulk` (SUPERADMIN, APP_ADMIN). El front lee la plantilla y envía cada fila de la hoja **Alumnos**
con sus columnas mapeadas y los valores tal como están en la hoja. Los horarios se importan igual con
`POST /api/schedules/bulk` (ver [horarios-schedules.md](horarios-schedules.md) §3.3).

## Columnas

| Columna | Campo | Valores |
|---|---|---|
| Nombres | `firstName` | Obligatorio, hasta 80 caracteres. |
| Apellidos | `lastName` | Obligatorio, hasta 80 caracteres. |
| Aula | `classroom` | Obligatorio. El nombre del aula del colegio (hoja **Aulas**), sin importar mayúsculas, tildes ni espacios. También se puede enviar `classroomId`. El aula debe estar habilitada. |
| Fecha de nacimiento | `birthDate` | Obligatorio. `15/04/2018`, `2018-04-15` o el número de serie de Excel. |
| Dirección | `address` | Obligatorio, hasta 200 caracteres. |
| Tipo de documento | `documentType` | Nombre del tipo (`GET /api/document-types`), o `documentTypeId`. Vacío con un documento: DNI. |
| Documento | `document` | Opcional. Con la longitud de su tipo (DNI 8). |
| Sale solo | `canLeaveAlone` | `Sí` / `No`. Vacío: No. |

El nivel, grado y sección salen del aula; el código del gafete se genera.

## Petición

```json
{
  "schoolId": "…",
  "dryRun": false,
  "rows": [
    { "row": 2, "firstName": "Lucía", "lastName": "Ramírez Torres", "classroom": "1 B PRIMARIA", "birthDate": "15/04/2018", "address": "Av. Los Olivos, San Martín de Porres", "documentType": "DNI", "document": "71234567", "canLeaveAlone": "No" },
    { "row": 3, "firstName": "Mateo", "lastName": "Quispe Soto", "classroom": "1 secundaria", "birthDate": "02/09/2017", "address": "Jr. Las Flores, Los Olivos", "canLeaveAlone": "No" }
  ]
}
```

- `schoolId`: solo SUPERADMIN; el APP_ADMIN importa siempre en su colegio.
- `row` (opcional): número de fila en la hoja, para los mensajes. Sin él se usa la posición + 2 (la fila 1 es la cabecera).
- Las celdas vacías pueden ir vacías (`""`), en `null` o sin la clave.
- También se acepta el arreglo de filas directamente como body. Máximo 1000 filas por petición.

## Respuesta

**Todos o ninguno.** Se validan todas las filas y, además, entre filas:

- documentos repetidos en el archivo o ya registrados en el colegio;
- capacidad de las aulas (alumnos actuales + los del archivo).

| Código | |
|---|---|
| `200` | Con `dryRun: true` (o `?dryRun=true`): `{ dryRun: true, valid, created: 0, ids: [] }`. No crea nada; sirve para mostrar los errores antes de confirmar. |
| `201` | `{ dryRun: false, valid, created, ids }`. |
| `400` | Alguna fila tiene errores; no se crea ninguna. `errors` lista todas, con los nombres de columna de la plantilla. |

```json
{
  "error": "3 filas con errores; no se importó ninguna",
  "errors": [
    { "row": 2, "message": "Aula \"1 B PRIMARIA\" no encontrada en el colegio" },
    { "row": 4, "message": "El documento 71234567 se repite (fila 3)" },
    { "row": 6, "message": "Nombres es obligatorio" }
  ]
}
```

Cada fila muestra el primer error que se encuentra en ella.

## Notas

- La hoja **Aulas** de la plantilla la puede llenar el front con `GET /api/classrooms` del colegio.
- La plantilla menciona "Carné de extranjería": solo se acepta si ese tipo existe en `DocumentType` (hoy el seeder crea
  DNI y Pasaporte).
