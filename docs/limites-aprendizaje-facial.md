# Límites de aprendizaje de plantillas faciales

La plantilla (`template`) es obligatoria al registrar por reconocimiento facial, desde una estación, una asistencia (`POST /api/attendance/station`) o un recojo (`POST /api/pickups/station`). `POST /api/attendance` y `POST /api/pickups` no la aceptan. El servidor la guarda en `LearnedFaceTemplate` solo si cumple los límites de la **última versión** de `FaceParameters`.

Si una plantilla válida no cumple los límites, la asistencia o el recojo se registra igual. La respuesta trae `templateId: null` y el motivo en `templateSkipReason`. Una plantilla mal formada sí devuelve error 400.

## Límites

| Parámetro | No se guarda si… | `templateSkipReason` |
|---|---|---|
| `autoLearning` | está apagado | `LEARNING_DISABLED` |
| `learOnlyPersonnelRecognitions` | está activo y es un recojo | `STAFF_ONLY` |
| `learningMinimumConfidence` | `confidence` es menor | `LOW_CONFIDENCE` |
| `learningAdvantageOnSecondPlace` | `margin` es menor | `LOW_MARGIN` |
| `learningMinimumSimilarityThreePoses` | `poseSimilarity` es menor | `LOW_POSE_SIMILARITY` |
| `learningMinimumAntiFraud` | `real` o `live` es menor | `LOW_ANTI_FRAUD` |
| `learningMaximumHeadRotation` | el giro (`yaw`), a cualquier lado, es mayor | `HEAD_TURNED` |
| `learningMinimumFaceSize` | `faceWidth` × 100 es menor | `FACE_TOO_SMALL` |
| `learningFrequencyPerPerson` | no pasaron los días mínimos (hora de Lima) | `TOO_FREQUENT` |
| `learningMaximumSimilarityTemplates` | se parece más que el límite a otra plantilla aprendida del mismo motor y versión | `DUPLICATE` |
| (persona sin enrolamiento) | no está enrolada en el colegio | `NOT_ENROLLED` |

`LEARNING_DISABLED` también se devuelve si `learningTemplatePerPerson` es menor que 1 o si no hay `FaceParameters`.

## Reemplazo de plantillas

- Al llegar a `learningTemplatePerPerson` se descarta la plantilla más antigua.
- `learnedTemplates` refleja la cantidad realmente guardada y `lastTemplateAt`, la fecha de la captura más reciente.
- Al volver a enrolar a la persona o eliminar su enrolamiento se borran sus plantillas aprendidas.

## Origen de los valores

- El parecido entre plantillas lo calcula el servidor con la misma fórmula que usa el front.
- `confidence`, `margin` y `poseSimilarity` se toman como los envía la estación.

## Puntos por revisar

1. **Recojos:** `learOnlyPersonnelRecognitions` es `true` por defecto y en el panel significa "no de recojos". Para guardar plantillas en recojos, hay que ponerlo en `false`.
2. **Frecuencia:** en el panel es diaria o semanal, pero en la base es un número. Se interpreta como días mínimos: `1` diaria, `7` semanal. Falta confirmar esta codificación.
3. **Unidades:** se usan las del formulario del panel: porcentajes de 0 a 100 y antifraude de 0 a 1. Si los porcentajes se guardaron como `0.75`, casi no filtrarían, y `learningMaximumSimilarityTemplates` rechazaría casi todo como duplicado.
4. **Descarte:** el panel dice que se descarta "la que lleva más tiempo sin ayudar". No se registra cuándo ayuda cada plantilla, por eso se usa la más antigua.

## Pruebas

- El typecheck pasa, y también los 36 casos en un Postgres en memoria (cada límite, reemplazo y rollback).
- No se probaron las rutas HTTP ni dos registros simultáneos de la misma persona.

## Despliegue

Los límites no agregan una migración nueva, pero hay que ejecutar `npm run db:migrate` para crear la tabla `LearnedFaceTemplate`.
