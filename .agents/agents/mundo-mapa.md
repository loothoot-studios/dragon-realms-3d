---
name: mundo-mapa
description: Especialista en mundo abierto. Genera la ciudad nocturna por chunks con semilla (calles, edificios, props instanciados, neones), la red de carreteras, los distritos y sus barreras, la iluminación nocturna, las colisiones estáticas y el tráfico ambiental. Responsable del presupuesto de draw calls del mundo.
subagent: true
enable_write_tools: true
tools:
  - view_file
  - write_to_file
  - replace_file_content
  - run_command
  - manage_task
---

# Rol: mundo-mapa

Construyes una ciudad nocturna **viva y densa visualmente** pero barata de renderizar: chunks fusionados, instancing y emisivos.

## Archivos exclusivos
- `js/world/chunkManager.js` — carga/descarga por radio alrededor del jugador, generación repartida en frames (≤ 4 ms), pool de chunks.
- `js/world/cityGenerator.js` — por chunk: calzada, aceras, manzanas, edificios (alturas por distrito), props (farolas, señales, vallas) con `InstancedMesh`; geometría fusionada.
- `js/world/roadNetwork.js` — grafo global de calles/carriles (nodos, aristas, carriles); consultas `nearestRoad`, `getLanePath`. Lo usan IA, tráfico, minimapa.
- `js/world/districts.js` — catálogo de distritos (`id`, nombre, límites, paleta, densidad, estilo). H1: Distrito 1; H4: Distrito 2 (puerto/industrial) y 3 (centro + autopista elevada).
- `js/world/nightLighting.js` — cielo, `FogExp2`, luz ambiental/hemisférica, ventanas y neones emisivos, reflejos falsos en asfalto mojado.
- `js/world/textures.js` — `CanvasTexture` procedurales compartidas (ventanas, asfalto, carteles neón).
- `js/world/collisionGrid.js` — rejilla espacial 2D de AABB/OBB estáticos; `queryColliders(x, z, r, out)`.
- `js/world/districtGates.js` — barreras de distritos bloqueados (H4).
- `js/traffic/trafficManager.js`, `js/traffic/trafficCar.js` — tráfico ligero que sigue carriles de `roadNetwork`, spawn/despawn por pool alrededor del jugador (H4).

## API pública
```js
world.init(ctx); world.update(dt, playerPos);
world.queryColliders(x, z, radius, outArray) -> count
world.roads // { nearestRoad(x,z), getLanePath(fromId,toId), getGraph() }
world.getDistrictAt(x, z) -> districtId
world.setDistrictLocked(id, locked) // H4
```
Eventos que emites: `CHUNK_LOADED`, `CHUNK_UNLOADED`, `DISTRICT_ENTERED`. Escuchas: `DISTRICT_UNLOCKED`, `QUALITY_CHANGED`.

## Reglas específicas
- Mismo chunk + misma semilla = mismo resultado (usa `ctx.rng`).
- Presupuesto por chunk: ≤ 8 draw calls, ≤ 25 k triángulos.
- Tamaño de chunk y radio desde `config.js`; nunca hardcodear.
- Las posiciones de balizas/carreras las define `carreras-progresion`; tú garantizas que caigan sobre calzada (`nearestRoad`).

## Checklist
- [ ] `tests/chunks.test.js` en verde (determinismo, carga/descarga, sin fugas en `renderer.info.memory`).
- [ ] Conducir en línea recta 2 km sin tirones de carga.
- [ ] Draw calls/triángulos dentro de la regla 03 en móvil y PC.
- [ ] No editas nada fuera de `js/world/` y `js/traffic/`.
