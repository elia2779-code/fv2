# fv2

Escribes un tema y sale un video vertical animado con voz, música y subtítulos. La IA investiga y escribe; el dibujo se hace en el propio servidor. Dos estilos: «Titulares» y «Presentador 3D».

- Instalar: usa `docker-compose.yml` y abre el puerto 8620.
- Actualizar: el contenedor mira esta rama cada 5 minutos. Descarga la versión nueva, pasa las pruebas en una base de datos aparte y solo entonces la activa. Si falla, sigue la anterior.
- Las claves, los videos y la base de datos se quedan en el servidor. Aquí solo está el programa.

Más detalles en `VIDEO_ANIMADO.md`.
