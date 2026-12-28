# fv2: videos animados

fv2 nace de Fábrica Viral 2.0. Todos los videos se dibujan en el propio servidor.

## Estilos (`videos.estilo`)
- `titulares` (por defecto): letras metálicas gigantes, ilustraciones, un color distinto por escena, subtítulos arriba.
- `presentador`: un personaje 3D propio en un estudio, con el contenido en una pantalla y subtítulos abajo. Mueve la boca según el volumen de la voz.

Las escenas y el guion son los mismos: en la revisión se puede cambiar de estilo y solo se repite el paso `render`.

## Flujo (8 pasos)
1. **Investigación** (`research`): Gemini con búsqueda de Google, Groq (GPT-OSS con browser_search) o Wikipedia. Si nadie puede buscar, el video se detiene: no se escriben guiones sin datos.
2. **Guion** (`script`): solo puede usar los datos investigados. Escenas cortas, una frase cada una.
3. **Escenas** (`visuals`): la sección de IA `storyboard` elige plantilla, titular, color y objetos. Después la sección `illustration` dibuja en SVG las escenas `ilustracion` (máximo 6, dos por petición). `plan.js` descarta cifras que no estén en el guion o la investigación; `ilustracion.js` limpia y valida los dibujos. Si un dibujo falla, la escena usa un objeto 3D.
4. **Voz** y 5. **Subtítulos**.
6. **Animación** (`render`): `@napi-rs/canvas` + `@ffmpeg-installer/ffmpeg` en un proceso aparte. Si falta memoria, reintenta a dos tercios de tamaño.
7. **Revisión** y 8. **Publicar** en Buffer. `steps_enabled.auto_publish` está apagado por defecto. Buffer recibe `shareNow`: sale en el momento.

## Videos automáticos (`src/horario.js`)
Ajustes → Videos automáticos. Cada 30 s mira si toca un turno (tabla `programados`, uno por día y hora), pide un tema nuevo a la IA y crea el video. Si una cifra del guion no está en la investigación, no se publica y espera revisión.

## Archivos
- `src/prompts.js`: instrucciones para las IA.
- `src/motor/plan.js`: escenas, validación y sincronización con la voz (sin dibujo).
- `src/motor/contenido.js`: lo que se dibuja en cada tipo de escena, igual para los dos estilos.
- `src/motor/dibujo.js`: los dos estilos, transiciones y subtítulos.
- `src/motor/ilustracion.js`: SVG de la IA separado en capas animadas.
- `src/motor/piezas3d/`: personaje y estudio, en dos pasadas de luz (`key` y `neon`) que se tiñen con la paleta.
- `src/motor/audio.js`: música y efectos generados por código.
- `src/habla.js`, `src/pronunciacion.js`, `src/pausas.js`: cómo se dice cada cifra y cada nombre en inglés, y las pausas de las comas.
- `src/copia.js`: lleva claves y ajustes de una instalación a otra en un archivo cifrado con la contraseña de la cuenta.
- `test/`: dibuja un video real y los dos estilos; si el servidor no puede, la versión no se publica.
