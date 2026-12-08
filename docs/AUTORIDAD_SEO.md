# Plan de autoridad SEO: transcriptoryt.com

Fecha: 25 de noviembre de 2026.

## Diagnóstico

**On-site (bien resuelto):** las 12 URL del sitemap responden 200, http y www redirigen con 301 a `https://transcriptoryt.com/`, robots.txt solo bloquea `/api/`, no hay `X-Robots-Tag`, cada página tiene su canónica, hreflang es/en, OG/Twitter y schema (WebSite, Organization, WebApplication, BreadcrumbList). Las páginas de herramienta tienen unas 900 palabras.

**Off-site (el problema real):** el dominio es nuevo y no tiene enlaces entrantes ni perfiles de marca. Hoy Google no tiene ninguna señal externa de que el sitio exista ni de que sea fiable. Ahí está el trabajo de autoridad.

**Schema de marca:** `Organization` usa `/assets/logo-512.png` y su lista `sameAs` (en `scripts/build-tool-pages.mjs`) ya incluye YouTube, X `@transcriptoryt_` y Bluesky `transcriptoryt.bsky.social` (25 nov). Cada perfil nuevo que se cree hay que agregarlo ahí, regenerar las páginas con `node scripts/build-tool-pages.mjs` y publicar con `Actualizar-web.cmd`.

## Principios

- **Sí:** enlaces de sitios reales y temáticos (educación, periodismo, podcasting, productividad, accesibilidad), directorios curados y comunidades donde la herramienta resuelva una duda concreta.
- **No:** comprar enlaces, PBN, paquetes de «300 directorios», intercambios masivos ni comentarios spam. Con un dominio nuevo, eso puede provocar una acción manual o hacer que los enlaces se ignoren.
- Ritmo natural: unos pocos enlaces buenos por semana, no 100 en un día.

## Fase 1: entidad de marca (semana 1)

Crear perfiles con el mismo nombre, logo y descripción, todos enlazando a la web. Fijan la entidad y alimentan `sameAs`.

| Perfil | Por qué |
|---|---|
| Canal de YouTube «transcriptoryt» | Encaja con el producto: demos de 30-60 s («cómo pasar un video de YouTube a texto») con enlace en la descripción. |
| X / Bluesky / Threads | Perfiles de marca baratos de mantener. |
| LinkedIn (página de empresa o perfil personal del autor) | Apoya la señal de E-E-A-T de «quién está detrás». |
| GitHub (si se publica algo del proyecto, aunque sea un ejemplo o el formateador SRT/VTT) | Es un enlace de dominio fuerte y atrae a público técnico. |

## Fase 2: directorios curados (semanas 1-3)

Enviar a pocos directorios, pero buenos. Comprobar en cada uno si el listado es gratis y si el enlace es `dofollow`, porque cambian a menudo.

- **AlternativeTo:** registrarlo como alternativa a Otter, HappyScribe, TurboScribe y Transkriptor. Es la fuente de enlaces y tráfico más relevante para este nicho.
- **SaaSHub**, **Product Hunt** (preparar el lanzamiento: un martes-jueves, con imágenes y primer comentario), **BetaList**, **Uneed**, **Fazier**, **Indie Hackers** (producto + post de construcción).
- **Directorios de IA:** TopAI.tools, Turbo0, Futurepedia y There's An AI For That. Revisar las condiciones; TAAFT es de pago.
- **En español:** directorios de recursos TIC para docentes (p. ej. blogs tipo «herramientas TIC», guías de bibliotecas universitarias sobre transcripción). Son los enlaces de mayor calidad temática.

### Estado y condiciones (revisado el 2026-11-25)

Las condiciones salen de páginas de terceros que a veces se contradicen. Confirmar en el formulario de cada sitio antes de enviar.

| Directorio | Coste | Enlace | Decisión | Estado |
|---|---|---|---|---|
| AlternativeTo | Gratis | Nofollow (comprobado en la ficha) | Publicada: https://alternativeto.net/software/transcriptoryt/ . Se publicó sin alternativas. El 2026-11-26 se sugirieron 6 (Otter.ai, TurboScribe, HappyScribe, Transkriptor, Notta, Descript), pendientes de moderación | Publicado 2026-11-26 |
| SaaSHub | Gratis | Dofollow en el botón superior «Visit website» (comprobado 2026-11-28); nofollow en el del pie y en GitHub | Publicada: https://www.saashub.com/transcriptoryt | Aprobado 2026-11-28 |
| Uneed | Su revisión automática dejó el producto **fuera de la cola gratuita** (probablemente porque la categoría de transcripción está saturada). Solo quedan Fast-track (19,99 USD; fecha en unos 14 días, dofollow con una puntuación de 10 votos o más) o fecha elegida (39,99 USD; dofollow garantizado) | Dofollow | Ficha completa guardada como borrador (cuenta creada el 2026-11-25): textos, Open Source, etiquetas Audio/Transcription/Open Source, categoría Business, redes. Falta decidir si se paga | Borrador |
| Fazier | Gratis con tres requisitos: dejar 3 comentarios útiles en otros productos, insignia visible en la web y DR mayor que 0 (Ahrefs). Plan Lite: 29 USD | Dofollow | Cuenta creada el 2026-11-25. Insignia «launched» en el pie de todas las páginas (`scripts/page.html`), publicada el 2026-11-26. El DR es 0, así que se espera a tener DR > 0 para enviar y dejar los 3 comentarios | En espera de DR |
| Turbo0 | Gratis solo con **DR de Ahrefs mayor que 10** y enlace de vuelta obligatorio (revisión en unas 2 semanas). Basic: 29,90 USD (49,90 sin oferta), sin esos requisitos | Dofollow (3 enlaces) | Revisado el 2026-11-26: con DR 0 no cumple. Reintentar con DR > 10 | En espera de DR |
| Product Hunt | Gratis | Nofollow, pero mucho tráfico y menciones derivadas | Al final de todo, cuando la web esté cerrada (solo hay un lanzamiento fuerte). La fecha del 8 de diciembre queda descartada (decisión del 2026-11-26) | Aplazado |
| Indie Hackers | Gratis | Nofollow | Ficha de producto + post «cómo lo construí» la semana del lanzamiento en PH | Aplazado |
| BetaList | Solo de pago desde 2026 (reembolso si lo rechazan) | Dofollow | Descartado por ahora | — |
| TopAI.tools | Solo de pago (desde 47 USD) | Nofollow | Descartado | — |
| Futurepedia | De pago (≈197 USD); su formulario dio 404 en noviembre | Nofollow | Descartado | — |
| There's An AI For That | De pago | — | Descartado | — |

Regla para las insignias: aceptar como máximo una o dos en el pie (empezar por Fazier si hace falta). Un pie lleno de insignias de directorios parece intercambio de enlaces y le resta confianza a la web.

### Segunda tanda: gratis, dofollow y sin requisito de DR (revisado el 2026-11-26)

Fuente: prueba de rel en fichas reales de letslaunch.today (agosto de 2026). **Revisado a mano el 2026-11-26: la lista estaba muy desactualizada; casi todos pasaron a pago, nofollow o piden enlace de vuelta.** Confirmar el rel en una ficha publicada antes de dar el enlace por bueno. Pocos y relevantes, no todos.

| Directorio | Por qué | Condición | Estado |
|---|---|---|---|
| OpenAlternative | Alternativas open source a SaaS: encaja perfecto (AGPL, alternativa a Otter/TurboScribe) | Cuenta (creada). Requisitos: 50+ estrellas en GitHub (**250+ si el repo tiene menos de 6 meses**) y commit en los últimos 3 meses. Cola gratis: uno por día laborable, puede tardar meses | En espera de estrellas (0 el 2026-11-26) |
| Future Tools | Directorio de IA curado | Revisión manual (Matt); el formulario tiene CAPTCHA de Cloudflare, lo completa Thiago | Enviado 2026-11-26 (Productivity, Free) |
| Startup Stash | Generalista con buena autoridad | Planes de 299-599 USD; existe «Apply for a free listing» (revisión de varias semanas, correo del dominio) | Solicitud gratis enviada 2026-11-26; falta confirmar el correo |
| Dang.ai | IA | Gratis solo con enlace de vuelta a dang.ai; Basic 49 USD | Descartado (regla de insignias) |
| AIxploria | IA | Solo de pago (desde 99 USD) y **todos los enlaces son nofollow** (su FAQ) | Descartado |
| Open Launch / TinyLaunch | Plataformas de lanzamiento | Open Launch: cola gratis llena hasta 2027; dofollow solo si top 3 del día o con insignia. TinyLaunch: dofollow solo para el top 3. Premium 12/39 USD (enlace pagado: no) | Descartado por ahora |

Descartados por pedir insignia o enlace recíproco en el plan gratuito: StartupBase, Twelve Tools, ScrollLaunch, TheSaaSDir.

### Tercera tanda: lista de SaaSHub Submit (filtrada el 2026-11-28)

Fuente: https://www.saashub.com/submit/list (110 sitios; DS = media de Moz DA y Ahrefs DR). Ya hechos o descartados antes: AlternativeTo, Uneed, BetaList, TAAFT, TopAI.tools, Futurepedia, Dang.ai, Aixploria, Twelve Tools, Startup Stash, Future Tools, OpenAlternative. Product Hunt, Indie Hackers, Hacker News (Show HN) y r/SideProject se guardan para el lanzamiento (nofollow, valen por tráfico). Fuera: comparadores B2B (G2, Capterra, GetApp, TrustRadius, GoodFirms, SoftwareSuggest, Crozdesk, SelectHub, SaaSworthy, spotSaaS, TechImply), herramientas para desarrolladores (Stackshare, DevHunt) y nichos ajenos.

Candidatos por revisar (coste, rel del enlace y requisitos), en este orden:

| Sitio | DS | Por qué |
|---|---|---|
| SourceForge | 92 | Proyectos open source; importa el repo de GitHub |
| Alternative.me | 55 | Alternativas a software, como AlternativeTo |
| StartupRanking | 70 | Ficha de startup gratis |
| Siteefy | 63 | Directorio de herramientas y SaaS |
| Nick Launches | 57 | Se anuncia con «get a backlink» |
| AppAgg | 54 | Agregador de aplicaciones |
| Toolify | 52 | Directorio grande de IA (comprobar si es de pago) |
| Startup Fame | 49 | Directorio de startups |
| SideProjectors | 48 | Escaparate de proyectos |
| Supertools | 48 | IA curada |
| PeerPush | 46 | Directorio comunitario |
| aitools.fyi | 37 | Directorio de IA |
| Productivity Directory | 23 | Categoría exacta (productividad) |

Se envían desde la pestaña Submit de la ficha (requiere iniciar sesión en SaaSHub), donde además se marca el progreso.

**Revisión del 2026-12-06 (cuatro candidatos de la tercera tanda):**

| Sitio | Coste | Enlace | Decisión |
|---|---|---|---|
| SourceForge | Gratis (cuenta + «Import from GitHub») | Nofollow (probado en una ficha real: el sitio y los enlaces externos llevan `rel=nofollow`) | Vale por visibilidad en su directorio open source, no por SEO. Requiere cuenta y crea un proyecto espejo del repo; decide Thiago |
| Alternative.me | Gratis, requiere cuenta con correo | No comprobado (sin ficha de muestra) | Sitio antiguo (destaca LimeWire y ExtraTorrent), sin fecha de actualización visible. Baja prioridad |
| StartupRanking | Gratis («Create it for free») | No comprobado: Cloudflare bloquea la lectura automática; no se elude | Pendiente de revisar a mano por Thiago |
| Siteefy | Efectivamente de pago: publicar gratis exige 300 puntos o 39 USD | No comprobado | Descartado (no se paga por enlaces) |

## Fichas pendientes de Fase 2

Todas en inglés y con los textos del kit. Logo `docs/marca/logo-512.png`, capturas de `docs/marca/capturas/`.

### Uneed (uneed.best → Submit)

- **Name:** transcriptoryt · **URL:** https://transcriptoryt.com/en/
- **Tagline:** Free audio & video to text. No sign-up.
- **Description:** la «Description» de AlternativeTo.
- **Categories:** Productivity, AI, Open Source (o Audio si aparece).
- **Pricing:** Free · **Launch:** cola gratuita.
- El día del lanzamiento: compartirlo en X/Bluesky/LinkedIn para llegar al mínimo de votos que mantiene el enlace dofollow.

### Fazier (fazier.com → Launch)

- Mismos textos. Plan gratuito → pide mostrar la insignia o un enlace a Fazier en la web; añadirla en el pie (`scripts/page.html` y `scripts/tool-page.html`) solo si se acepta la regla de arriba.

### Turbo0 (turbo0.com → Submit)

- Mismos textos. Categoría: AI Audio / Transcription. Elegir el plan gratuito; si pide enlace de vuelta, aplicar la misma regla que Fazier.

### Product Hunt (producthunt.com → Launch)

- **Fecha:** martes 8 de diciembre de 2026 (se publica a las 00:01 hora del Pacífico). Evitar la semana de Acción de Gracias.
- **Name:** transcriptoryt · **Tagline (≤60):** Free, open-source audio & YouTube transcription
- **Topics:** Productivity, Open Source, Artificial Intelligence.
- **Galería:** las capturas de `docs/marca/capturas/` (empezar por `en-home-1280x800.png`) + el GIF de 15 s del kit.
- **First comment (maker):** quién eres, por qué lo hiciste (transcribir sin cuenta y sin subir audio sensible), cómo funciona el modo en el dispositivo, que es AGPL con el enlace a GitHub, y una pregunta concreta a la comunidad.
- Antes: avisar a contactos con días de margen; que voten y comenten con cuentas propias. No pedir votos en masa ni a desconocidos.
- Ese día: responder a cada comentario.

### Indie Hackers (indiehackers.com)

- Crear la ficha de producto con los mismos textos.
- Post la semana de PH: «I built a free, open-source transcriber that can run Whisper in your browser»: stack (FastAPI + Whisper en navegador + Groq), coste del VPS, qué aprendiste. Sin tono de anuncio.

## Fase 3: menciones editoriales (semanas 2-8)

1. **Listados «mejores transcriptores gratis»:** buscar artículos en español que comparen herramientas gratuitas (blogs de productividad, educación, podcasting y periodismo; no los de competidores como HappyScribe o Sonix, que no van a enlazarte). Escribir a cada autor con la plantilla de abajo.
2. **Bibliotecas y centros de apoyo universitarios:** muchas publican guías de «herramientas para transcribir entrevistas» para tesistas. Que el modo «En este dispositivo» no suba el audio es un argumento fuerte para investigación con datos sensibles.
3. **Comunidades:** responder con ayuda real en Reddit (r/podcasting, r/Teachers, r/estudiantes, r/SideProject), foros de podcasters y grupos de docentes. Divulgar siempre que eres el autor.
4. **Activo enlazable (opcional, gran retorno):** una guía o estudio propio, p. ej. «Precisión de Whisper en español por acento: 30 audios probados» o «Cómo transcribir entrevistas para tu tesis sin subir el audio». Es lo que la gente cita y enlaza de forma natural.

**Objetivos y correos listos (2026-11-26):** 7 sitios (Educación 3.0, Juventud Técnica, guías de bibliotecas de UPR Mayagüez y Temple, Outils Tice, José Facchin, Cinco Noticias) con contacto y correo personalizado en [`docs/outreach/fase3-correos.md`](outreach/fase3-correos.md). Se priorizó la Fase 3 antes de Product Hunt para conseguir DR > 0 y desbloquear Fazier (DR > 0) y Turbo0 (DR > 10).

### Plantilla de contacto

> Asunto: Una herramienta gratuita para tu artículo sobre transcripción
>
> Hola, [nombre]:
>
> Leí tu artículo «[título]». Lo encontré muy útil, sobre todo [detalle concreto].
>
> Hice transcriptoryt.com, un transcriptor gratuito y sin registro. Transcribe archivos y enlaces de YouTube, y tiene un modo que procesa el audio en el propio navegador, sin subirlo, pensado para entrevistas o material sensible. Exporta TXT, Word, SRT y VTT.
>
> Si te parece que encaja en tu lista, me encantaría que lo consideraras. Y si tienes alguna crítica, también me sirve.
>
> Gracias, [nombre]

Personalizar siempre la primera línea. No enviar en masa.

## Kit de textos para perfiles y directorios

**Nombre:** transcriptoryt
**Categoría:** Productividad / Audio / Herramientas de IA
**Precio:** gratis, sin cuenta (límite diario de uso)

**Lema (ES):** Audio y video a texto, gratis y sin registro.
**Tagline (EN):** Free audio & video to text. No sign-up.

**Corta (ES, ~150 caracteres):** Transcribe audio, video y enlaces de YouTube a texto gratis y sin registro. Descarga TXT, Word, SRT o VTT, o transcribe sin subir el audio.

**Short (EN):** Transcribe audio, video and YouTube links to text for free, no account. Download TXT, Word, SRT or VTT, or transcribe on-device without uploading.

**Larga (ES):** transcriptoryt convierte audio y video a texto sin crear una cuenta. Tiene dos modos: «Servidor», que acepta archivos de hasta 500 MiB y enlaces como YouTube, y «En este dispositivo», que ejecuta Whisper en el navegador: los archivos no salen de tu equipo y los enlaces de YouTube se transcriben sin consumir minutos. Exporta TXT, Markdown, DOCX y subtítulos SRT/VTT con marcas de tiempo. Pensado para estudiantes, periodistas, podcasters y docentes.

**Long (EN):** transcriptoryt turns audio and video into text without an account. Server mode handles files up to 500 MiB and links such as YouTube; on-device mode runs Whisper in your browser: chosen files never leave your computer, and YouTube links are transcribed without using daily minutes. Export TXT, Markdown, DOCX and SRT/VTT subtitles with timestamps. Built for students, journalists, podcasters and teachers.

**Imágenes necesarias:** logo PNG 512×512, `social-card.png` (ya existe, 1200×630), 3-4 capturas (portada, transcripción en curso, descarga, modo móvil) y un GIF de 15 s.

## Ficha para AlternativeTo

Se envía en inglés (el sitio es en inglés) desde alternativeto.net → **Add Application**. Requiere cuenta; la revisión es manual y puede tardar días.

- **Name:** transcriptoryt
- **Website:** https://transcriptoryt.com/en/
- **Platforms:** Online (Web-based), Self-Hosted
- **License:** Free, **Open Source** (AGPL-3.0, código en https://github.com/trsdwill-glitch/transcriptoryt). En AlternativeTo el filtro «open source» es muy usado: marcarlo.
- **Category:** Audio & Music → Transcription (o Speech to text)
- **Tags:** transcription, speech-to-text, youtube-to-text, subtitles, srt, whisper, privacy-focused, no-registration-required
- **Alternative to:** Otter.ai, TurboScribe, Happy Scribe, Transkriptor, Descript, Notta
- **Short description:** Free audio, video and YouTube transcription with no account. Export TXT, Word, SRT or VTT, or transcribe on-device with Whisper.
- **Description:** transcriptoryt turns audio, video and YouTube links into text without an account. Server mode handles files up to 500 MB and up to five links or files per job, with one combined document or a ZIP. On-device mode runs Whisper in your browser: chosen files never leave your computer, and for YouTube links the server only fetches the audio, so it uses no transcription provider and no daily minutes. Export TXT, Markdown, DOCX and SRT/VTT subtitles with timestamps. Open source under AGPL-3.0.
- **Features:** No registration required, Privacy focused, Subtitles, Batch processing, Open source. No marcar «Ad-free» ni «Works offline»: el sitio tiene espacios previstos para anuncios y necesita conexión para cargarse.
- **Imágenes:** `docs/marca/logo-512.png` como icono; capturas en `docs/marca/capturas/` (usar primero `en-home-1280x800.png`).

Enviada el 2026-11-25 (cola gratuita). Sus enlaces suelen ser nofollow: aporta marca y tráfico, no autoridad directa.

## Ficha para SaaSHub

Se envía desde saashub.com → **Submit a Product**, en inglés. Reglas: producto lanzado, dominio propio, en inglés. Sin competidores listados, el envío va al final de la cola. Verificar el producto (requiere un correo en @transcriptoryt.com) le da prioridad.

- **Name:** transcriptoryt
- **Website:** https://transcriptoryt.com/en/
- **Tagline:** Free, open-source audio, video and YouTube transcription
- **Description:** la misma descripción completa de AlternativeTo.
- **Pricing:** Free
- **Categories:** Transcription, Speech To Text, AI, Productivity, Open Source
- **Competitors:** Otter.ai, TurboScribe, Happy Scribe, Transkriptor, Rev, Descript, Sonix, Notta
- **Logo y capturas:** las mismas de AlternativeTo.
- Enviada y verificada el 2026-11-26 (cola gratuita, con correo del dominio). Ficha completa: detalles, precios, competidores, categorías, imágenes, features y Q&A.
- Después de la aprobación, su pestaña **Submit** lista unos 110 directorios para seguir enviando: elegir solo los gratuitos y relevantes.

## Medición

- Search Console → **Enlaces → Sitios externos con más enlaces**: revisar cada semana.
- Search Console → **Rendimiento**: impresiones de «transcribir audio a texto», «youtube a texto» y «video a texto».
- Llevar una hoja con: fecha, sitio, URL, estado (enviado/publicado/rechazado) y si el enlace es dofollow.
- Expectativa realista: las primeras señales tardan de 4 a 8 semanas; las palabras clave principales son muy competidas (VEED, HappyScribe, TurboScribe), así que conviene empezar por long-tail («transcribir entrevista sin subir audio», «youtube a srt gratis»).
