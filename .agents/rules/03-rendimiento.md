---
trigger: always_on
description: Presupuesto de rendimiento y mapa por chunks para 60 FPS en móvil y PC.
---

# 03 — Rendimiento (60 FPS móvil y PC)

## Bucle
- Física/lógica a **paso fijo 60 Hz** (acumulador, máx. 5 sub-pasos); render interpolado con `alpha`.
- **Cero allocations por frame** en `update`/`render`: reutilizar `Vector3`/`Quaternion` temporales de módulo, arrays preasignados, pools (`js/core/pool.js`).
- Nada de `Array.map/filter/forEach` con closures nuevas en caminos calientes; usar `for` clásico.

## Mapa por chunks
- Chunks de **200 m × 200 m**, generados con semilla.
- Radio de carga: **1** (móvil, 3×3) / **2** (PC, 5×5). Definido en el perfil de calidad de `config.js`.
- Generación **repartida en frames** (presupuesto ≤ 4 ms/frame); chunks salientes vuelven a un pool.
- Geometría estática **fusionada por chunk** (1–3 materiales por chunk). Props repetidos con **`InstancedMesh`**.
- **Niebla** (`FogExp2`) para ocultar el borde de carga.

## Presupuestos
| Métrica | Móvil | PC |
|---|---|---|
| Draw calls | < 120 | < 250 |
| Triángulos | < 300 k | < 800 k |
| `PointLight`/`SpotLight` activas | ≤ 2 | ≤ 4 |
| Sombras | off | 1 direccional, mapa ≤ 1024 |
| `pixelRatio` máx. | 1.5 | 2 |
| Coches IA + tráfico | ≤ 4 + 16 | ≤ 5 + 30 |

## Iluminación nocturna
- Ventanas, farolas y neones con **materiales emisivos**/texturas, no luces reales.
- Preferir `MeshLambertMaterial`/`MeshBasicMaterial`; `MeshStandardMaterial` solo en el coche del jugador.
- Sin post-procesado pesado (bloom full-screen prohibido en móvil).

## Calidad adaptativa
- `js/core/perfMonitor.js` mide FPS; si cae < 50 durante 3 s baja un nivel (pixelRatio → radio de chunks → densidad de props → tráfico). Sube si > 58 durante 10 s.

## Colisiones
- Rejilla espacial 2D con AABB/OBB y círculos. Nunca raycast contra mallas de la ciudad en cada frame.

## Otros
- `dispose()` de geometrías/materiales/texturas al liberar; vigilar `renderer.info.memory`.
- Texturas canvas ≤ 512 px en móvil, potencia de 2, reutilizadas entre chunks.
- El DOM del HUD no se toca en cada frame (ver regla 04).
