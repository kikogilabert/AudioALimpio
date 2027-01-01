# Cómo colaborar

Las mejoras son bienvenidas. Para fallos e ideas, abre una issue. Si es un cambio grande, coméntalo ahí antes de programarlo.

1. Haz un fork y crea una rama.
2. `npm install` y `npm run dev`.
3. Antes de enviar el pull request, comprueba que pasan `npm test` y `npm run build`.
4. Explica qué cambia y cómo lo has probado. Si toca el audio, di en qué navegador.

## Qué hay que respetar

- El audio no sale del navegador.
- No subas claves de API, ni grabaciones o transcripciones de otras personas.
- Si añades un destino de red, tiene que aparecer en la CSP de `next.config.mjs` y estar justificado en el pull request.

Al enviar un cambio aceptas que se publique con la licencia MIT del proyecto.
