# A limpio

Transcribe clases en el navegador, en directo o desde una grabación, con [TinyASR](https://github.com/dkaraush/tinyasr). No hay servidor: Vercel solo sirve los archivos, y el audio y los textos se quedan en el navegador de cada persona (IndexedDB). La única excepción es el texto que cada uno decida enviar a OpenAI o Anthropic con su propia clave.

## Publicar en Vercel

1. Sube esta carpeta a un repositorio de GitHub:
   ```bash
   git init && git add . && git commit -m "AudioALimpio: transcripción de clases en el navegador"
   git remote add origin <tu-repo> && git push -u origin main
   ```
2. En Vercel: Add New, Project, importa el repositorio y pulsa Deploy. No hacen falta variables de entorno.

También vale `npx vercel --prod` desde la carpeta.

## En local

```bash
npm install
npm run dev     # http://localhost:3000
npm test
```

El micrófono solo funciona en `localhost` o con HTTPS.

## Estructura

| Ruta | Qué hace |
|---|---|
| `lib/job.ts` | La transcripción en marcha: directo, archivo y repaso |
| `lib/engine.ts` | Descarga y caché del modelo, mensajes con el worker |
| `lib/decode.ts` | Extrae el audio de archivos de audio y vídeo (Mediabunny) |
| `lib/capture.ts` | Micrófono y audio de una pestaña |
| `lib/segments.ts` | Párrafos, sincronía y edición sin perder los tiempos |
| `lib/subjects.ts` | Asignaturas: nombres, idioma y palabras difíciles de cada una |
| `lib/db.ts` | Guardado local: textos y audio en trozos de 5 s |
| `public/engine/` | TinyASR compilado a WebAssembly y su worker |
| `public/models/` | Modelos: español (`en-es-it-pt`), inglés (`en-ru-uk`), voz y párrafos |

Las cabeceras COOP/COEP de `next.config.mjs` permiten usar varios núcleos. Si se quitan funciona igual, pero más lento.
Si cambias los modelos, sube `MODELS_VERSION` en `lib/engine.ts`.

## Límites conocidos

- Una hora de audio ocupa unos 115 MB en el navegador. Se puede borrar el audio y conservar el texto.
- Capturar una pestaña requiere Chrome o Edge en ordenador.
- No distingue quién habla. Las frases enteras en un idioma distinto del elegido pueden perderse.
- Borrar los datos del navegador borra las transcripciones.

## IA

- **Copiar para tu IA:** genera un texto con instrucciones y la clase, sin clave. Las instrucciones están en `lib/study.ts`.
- **Clave de API:** OpenAI o Anthropic (`lib/ai.ts`). La petición sale del navegador directa al proveedor. La clave solo se guarda si se marca la casilla, en ese navegador. La política CSP de `next.config.mjs` limita las conexiones a esos dos destinos.

## Colaborar

Lee [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia

El código de este proyecto es [MIT](LICENSE): puedes usarlo, modificarlo y compartirlo, también con fines comerciales, si conservas el aviso de licencia.

Estos componentes mantienen la suya:

| Componente | Licencia |
|---|---|
| TinyASR y sus modelos (`public/engine/*.wasm`, `public/models/`), y las partes de `worker.js` y `helper.js` adaptadas de su demo | Apache 2.0, en `public/engine/LICENSE-tinyasr.txt` |
| Silero VAD (`public/models/silero_vad.onnx.gz`) | MIT |
| Mediabunny | MPL 2.0 |
| Atkinson Hyperlegible Next | OFL 1.1 |
