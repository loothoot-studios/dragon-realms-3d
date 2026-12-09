---
trigger: always_on
description: Propiedad exclusiva de archivos por subagente y protocolo de cambios entre dominios.
---

# 05 — Propiedad de archivos

| Agente | Puede crear/editar | Solo lectura |
|---|---|---|
| `arquitecto` | `index.html`, `js/main.js`, `js/core/**`, `js/vendor/**`, `docs/**`, `README.md`, `AGENTS.md`, `.agents/**` | todo lo demás |
| `fisica-auto` | `js/vehicle/**`, `js/camera/**` | todo lo demás |
| `mundo-mapa` | `js/world/**`, `js/traffic/**` | todo lo demás |
| `carreras-progresion` | `js/race/**`, `js/ai/**`, `js/progression/**` | todo lo demás |
| `ui-qa` | `css/**`, `js/ui/**`, `tests/**` | todo lo demás |

## Protocolo
1. **Nunca** editar un archivo fuera de tu columna, ni "arreglos rápidos".
2. ¿Necesitas un evento o API nueva de otro dominio? Pídelo al dueño (y a `arquitecto` si afecta a `events.js`, `config.js` o `CONTRACTS.md`). Describe: nombre, payload/firma, unidades, quién emite y quién escucha.
3. Contratos compartidos (`js/core/events.js`, `js/core/config.js`, `docs/CONTRACTS.md`) son **exclusivos de `arquitecto`**.
4. Al terminar una tarea, reporta: archivos tocados, APIs/eventos añadidos o consumidos, y resultado de tests.
5. Archivos nuevos solo dentro de tus carpetas. Si un archivo no encaja en ninguna, decide `arquitecto`.
6. `ui-qa` puede **reportar** bugs en cualquier dominio, pero no corregirlos fuera de sus carpetas.
