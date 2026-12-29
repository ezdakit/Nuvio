# Nuvio

Copia de seguridad y mantenimiento de la configuración de una cuenta de [Nuvio](https://nuvio.tv) mediante GitHub Actions y la API de la nube de Nuvio (`https://api.nuvio.tv`). Incluye también **MiNuvio**, una app para el móvil para ver los catálogos de un perfil (con enlace a FilmAffinity) y añadir títulos a la biblioteca compartiendo su ficha de IMDb.

## Qué incluye

| Ruta | Qué es |
|---|---|
| `.github/workflows/nuvio-backup.yml` | **Backup Nuvio**: descarga toda la configuración de la cuenta al repo. Lo lanza cada mañana la revisión diaria programada en Claude (no tiene cron en GitHub) y también se puede lanzar a mano. |
| `.github/workflows/nuvio-restore.yml` | **Nuvio restore**: vuelve a subir a Nuvio un backup del repo. |
| `.github/workflows/nuvio-clean.yml` | **Limpiar configuración Nuvio**: quita restos de addons y colecciones que ya no existen. |
| `.github/workflows/nuvio-clone-settings.yml` | **Copiar ajustes entre perfiles**: copia los ajustes del perfil principal a los demás perfiles. |
| `.github/workflows/nuvio-copy-to-account.yml` | **Copiar perfil principal a otra cuenta**: copia el perfil principal de esta cuenta al perfil principal de la cuenta de otra persona. |
| `.github/workflows/nuvio-fix-watched.yml` | **Reparar vistos (IDs de Cinemeta)**: deja el historial, el progreso y la biblioteca con IDs de IMDb (`tt…`), como Cinemeta. Quita los duplicados `tmdb:…` (antes se aseguran sus equivalentes `tt…`). Con `biblioteca` marcado (por defecto) hace lo mismo con la biblioteca. Scripts en `ids/`. |
| `.github/workflows/pages-minuvio.yml` | **Publicar PWA MiNuvio**: publica la carpeta `minuvio/` en GitHub Pages cada vez que cambia. |
| `minuvio/` | **MiNuvio**: la app web (PWA) para el móvil. Ver [MiNuvio](#6-minuvio-app-para-el-móvil). |
| `cleanup/` | Filtros `jq` que usa el workflow de limpieza. |
| `portadas/generos/` | Imágenes de portada de las colecciones por género. Las colecciones de Nuvio las enlazan por su URL pública (`raw.githubusercontent.com/.../portadas/generos/<género>.png`), por eso el repo es público. Si se renombra o borra una, la colección se queda sin portada. |
| `conf_fuengiles/` | El backup: ficheros JSON legibles, con los secretos ofuscados. |
| `conf_fuengiles/encrypted/` | Copias completas de los ficheros con secretos, cifradas con GPG (AES‑256). Son las que se usan para restaurar. |

### Contenido del backup (`conf_fuengiles/`)

- **Cuenta y perfiles**: `account.json`, `profiles.json`, `table_profiles.json`, `profile_locks.json`.
- **Configuración**: addons (`table_addons.json`), plugins (`table_plugins.json`), ajustes por perfil y plataforma (`table_profile_settings_blobs.json`), pantalla de inicio (`table_home_catalog_settings.json`), colecciones (`collections_pN.json`).
- **Uso**: biblioteca (`library_pN.json`), progreso (`watch_progress_pN.json`), historial (`watched_items_pN.json`), calendario (`calendar_series_pN.json`).
- **Credenciales**: proveedores (`provider_credentials_pN.json`), trackers (`table_user_tracker_tokens.json`, `table_profile_tracker_settings.json`), servidores multimedia (`media_servers_pN.json`).
- `sync_overview.json`: resumen de cuántos elementos hay por perfil.

`pN` es el número de perfil (`p1` = perfil principal).

### Cómo se protegen los secretos

- Los ficheros legibles del repo tienen las claves, tokens, contraseñas y segmentos de URL con credenciales ofuscados (`abcd…[oculto 32]`). Sirven para consultar, **no para restaurar**.
- Los ficheros que tienen secretos se guardan además completos y cifrados en `encrypted/`. Junto a cada uno hay una huella HMAC (`.hmac`), de modo que solo se vuelven a cifrar, y a hacer commit, cuando el contenido cambia.
- Antes de cada commit, el backup comprueba que no queda ningún secreto sin ofuscar. Si queda alguno, no se guarda nada.

## Puesta en marcha

En **Settings → Secrets and variables → Actions** del repositorio, crea estos secrets:

| Secret | Para qué |
|---|---|
| `NUVIO_EMAIL` | Email de la cuenta de Nuvio. |
| `NUVIO_PASSWORD` | Contraseña de la cuenta de Nuvio. |
| `NUVIO_PUBLISHABLE_KEY` | Clave pública (`apikey`) de la API de Nuvio. |
| `BACKUP_PASSPHRASE` | Contraseña para cifrar y descifrar los backups. **Guárdala aparte**: sin ella no se pueden restaurar los ficheros cifrados. |

## Guía de uso

Todos los workflows se lanzan desde **Actions → (nombre del workflow) → Run workflow**.

Los que escriben en Nuvio (restaurar, limpiar, copiar ajustes y copiar a otra cuenta) siguen las mismas reglas de seguridad:

- Arrancan en **modo prueba** (`dry_run` activado): muestran en el log lo que harían, sin cambiar nada.
- Para aplicar los cambios de verdad hay que desmarcar `dry_run` y escribir una frase de confirmación en `confirm`.
- Nunca se ejecutan dos a la vez (comparten el grupo de concurrencia `nuvio-write`).

Recomendación: lanza **Backup Nuvio** a mano antes de cualquier cambio importante, para tener un punto al que volver.

### 1. Backup Nuvio

No tiene cron propio: lo lanza cada mañana la revisión diaria programada en Claude justo antes de revisar el backup. Para lanzarlo a mano no hace falta rellenar nada. La opción `discover` lista en el log las funciones y tablas que expone la API, y solo sirve para investigar.

Si algo ha cambiado, el resultado es un commit en `conf_fuengiles/`.

### 2. Nuvio restore

Sube a Nuvio el contenido de una carpeta de backup.

| Parámetro | Uso |
|---|---|
| `backup_dir` | Carpeta del backup (por defecto `conf_fuengiles`). |
| `mode` | `configuracion`: perfiles, addons, ajustes, inicio y colecciones. `uso`: biblioteca, progreso e historial. `completo`: las dos cosas. `personalizado`: según las casillas. |
| `profile_filter` | `all` o números de perfil (`1,2`). Para restaurar los perfiles en sí hace falta `all`. |
| Casillas `restore_*` | Qué restaurar en modo `personalizado`. Las marcadas como INTERNAL o SENSITIVE (plugins, credenciales, trackers…) están desactivadas por defecto. |
| `confirm` | `RESTORE NUVIO` |

Ojo: perfiles, addons y colecciones se **sustituyen** por completo. Biblioteca, progreso e historial se añaden sin borrar lo que ya haya.

### 3. Limpiar configuración Nuvio

Trabaja sobre el estado **actual** de la cuenta, no sobre el backup:

- **`clean_home`**, en la pantalla de inicio:
  - quita los catálogos de addons desinstalados y las colecciones borradas;
  - añade las colecciones que falten;
  - pone primero las que están fijadas arriba;
  - renumera las posiciones;
  - pone el campo `key` en todas las entradas, como las guarda la app del móvil (las guardadas desde la TV no lo llevaban).
- **`clean_settings`**, en los ajustes: quita del destacado (hero) de TV los catálogos que ya no existen y normaliza el idioma de TMDB (`es-Es` → `es-ES`). Si el destacado se queda sin ningún catálogo válido, se borra la selección y la TV vuelve a usar automáticamente los catálogos visibles.
- **`profiles`**: perfiles a limpiar. Por defecto solo el principal (`1`); también `todos` o una lista (`2,3`).

Los perfiles con "Usar addons principales" se limpian con los catálogos de los addons del perfil principal. Si un perfil no tiene addons propios y tampoco usa los principales, se omite (con un aviso) para no vaciarle el inicio.

En el log se ve, por perfil, cómo queda el inicio (visible u oculto) y qué catálogos de los addons no están en la lista: la app los añadiría como visibles.

Frase de confirmación: `LIMPIAR NUVIO`.

**Destacado en la TV con el diseño Moderno:** en ese diseño la app no muestra la opción de elegir los catálogos del destacado. Para elegirlos, cambia a Clásico o Cuadrícula, márcalos y vuelve a Moderno. La elección se mantiene y se comparte con las demás TV del mismo perfil. El destacado del móvil se guarda solo en el teléfono, así que no se sincroniza ni se puede copiar entre perfiles.

### 4. Copiar ajustes entre perfiles

Sirve para que todos los perfiles se comporten igual que el principal sin configurarlos uno a uno en cada dispositivo. Lee y escribe directamente en la nube, sin pasar por el backup.

**Antes de usarlo:** crea los perfiles en la app y activa en cada uno **"Usar addons principales"**. Los addons no se copian: con esa opción, cada perfil usa siempre los del perfil principal, y un cambio en un addon del principal vale para todos. El workflow avisa si algún perfil no tiene la opción activada.

Los debrid que van configurados dentro de la URL de un addon (por ejemplo AllDebrid en Peerflix) se comparten automáticamente con esa opción, porque forman parte del propio addon.

| Parámetro | Por defecto | Uso |
|---|---|---|
| `source_profile` | `1` | Perfil del que se copian los ajustes. |
| `targets` | `todos` | `todos` = todos los perfiles menos el de origen, o una lista (`2,3`). |
| `platforms` | `todas` | Plataformas de ajustes a copiar (`mobile`, `tv`, `desktop`). |
| `copy_settings` | sí | Reproductor, selección de fuentes, idiomas, estilo de la interfaz, etc. |
| `target_experience_mode` | `sencillo` | Interfaz de los perfiles de destino en la app de TV: `sencillo`, `avanzado` o `igual_que_origen`. |
| `copy_theme_color` | no | Color de tema (`theme_settings.selected_theme`: AMBER, EMERALD, ROSE…). Si no se marca, cada perfil conserva su color, y el resto del tema sí se copia. |
| `copy_home` | sí | Pantalla de inicio: catálogos, orden y títulos. |
| `copy_collections` | sí | Colecciones (**sustituye** las del perfil de destino). |
| `copy_shared_services` | sí | Servicios compartidos: copia los ajustes **y las claves de API** de TMDB, MDBList, debrid integrado (Real-Debrid, Premiumize, TorBox), AnimeSkip e IntroDB. Así no hay que meterlas a mano en cada perfil. |
| `copy_trakt` | no | Ajustes de Trakt. Trakt es una cuenta personal: si se comparte, lo que vea cada perfil se marca como visto en la misma cuenta. |
| `copy_track_preferences` | no | Pistas de audio y subtítulos recordadas en cada título. Si no se marca, cada perfil conserva las suyas. |
| `confirm` | | `COPIAR AJUSTES` |

En modo prueba, el log lista por perfil y plataforma qué ajustes cambiarían, sin mostrar sus valores. Las claves de API se enmascaran siempre en el log.

**Después de aplicarlo**, reinicia la app (o cambia de perfil) en cada dispositivo: Nuvio descarga los ajustes de la nube al arrancar.

Relánzalo cada vez que cambies algo en el perfil principal que quieras llevar al resto. Si alguien cambia un ajuste en un perfil secundario, ese cambio se mantiene hasta la siguiente copia.

### 5. Copiar perfil principal a otra cuenta

Sirve para configurar la cuenta de Nuvio de otra persona igual que tu perfil principal. Se elige qué partes copiar al perfil principal de su cuenta; cada una **sustituye** a la del destino y las que no se marcan se quedan como estaban:

| Parte | Por defecto | Qué copia | Necesita |
|---|---|---|---|
| `copy_addons` | sí | Addons | `alldebrid_key` y las URLs de sus addons personales |
| `copy_settings` | sí | Ajustes de todas las plataformas | — |
| `copy_home` | sí | Pantalla de inicio | — |
| `copy_collections` | sí | Colecciones. Quedan iguales que las tuyas: si no tienes ninguna, **se borran las del destino** | — |
| `copy_keys` | sí | Claves de API de TMDB y MDBList | `tmdb_key` y/o `mdblist_key` |

Siempre hacen falta `dest_email` y `dest_password`. Si falta algún dato que necesita una parte elegida, el workflow se para antes de tocar nada y dice cuál.

**Addons personales.** PeLis, AIOMetadata, Nebula y Reborn llevan dentro la configuración de cada uno (Nebula y Reborn, también la clave de AllDebrid), así que cada cuenta usa los suyos y los tuyos nunca se copian. Para cada uno se usa la URL que indiques o, si la dejas vacía, la que el destino ya tenga instalada. Si falta alguna, el workflow se para antes de tocar nada, salvo que elijas seguir sin ella (`allow_missing_addons`). Si pegas la tuya por error, se para siempre.

Ajustes, inicio y colecciones se adaptan solos al PeLis y al AIOMetadata del destino. Si sus addons no tienen alguna de las filas que se ven en tu inicio, el workflow también se para, salvo que elijas seguir (`allow_missing_rows`).

**Opciones:**

| Opción | Por defecto | Qué hace |
|---|---|---|
| `copy_theme_color` | sí | Copia el color de tema. Si no, el destino conserva el suyo. |
| `copy_trakt` | no | Copia los ajustes de Trakt (no la cuenta). |
| `copy_track_preferences` | no | Copia las pistas de audio y subtítulos recordadas en cada título. |
| `experience_mode` | `sencillo` | Interfaz de la TV del destino: `sencillo`, `avanzado` o `igual_que_origen`. |
| `other_addons` | `parar` | Qué hacer con otros addons que lleven una clave o configuración tuya en la URL: `parar` y decir cuáles son, `no_copiar` o `copiar` tal cual. |
| `allow_missing_addons` | no | Sigue aunque falte la URL o la clave de algún addon. Ese addon no se copia. |
| `allow_missing_rows` | no | Sigue aunque a los addons del destino les falten filas visibles de tu inicio. Esas filas no salen. |

Las tres primeras y `experience_mode` solo cuentan si se copian los ajustes.

No copia nunca la biblioteca, el progreso, el historial, la cuenta de Trakt ni tus claves de AnimeSkip, IntroDB o debrid integrado. Tampoco cambia el nombre, avatar ni color de su perfil.

| Parámetro | Uso |
|---|---|
| `dest_email`, `dest_password` | Cuenta de Nuvio de destino. |
| `copy_*` | Partes que se copian (tabla de arriba). |
| `alldebrid_key` | Clave de AllDebrid del destino. La necesita Peerflix. |
| `tmdb_key`, `mdblist_key` | Claves de API del destino. Con `copy_keys` hace falta al menos una; la que se deje vacía se conserva. |
| `pelis_url`, `aiometadata_url`, `nebula_url`, `reborn_url` | URLs de los addons personales del destino (ver abajo). Vacías = las que ya tenga instaladas. |
| `confirm` | `COPIAR A OTRA CUENTA` |

**Los datos no se guardan.** El workflow los lee del evento de la ejecución y los enmascara antes de escribir nada en el log, que es público. No se escriben en el repo. Aun así, el formulario de GitHub los muestra en claro mientras se escriben.

**Addons con credenciales:**

- **Peerflix**: tu URL está cifrada (`enc_…`), así que se rehace en claro con `PEERFLIX_OPTIONS` (definido en el workflow) y la clave de AllDebrid del destino. `PEERFLIX_OPTIONS` copia tu configuración actual: audio en español de España e inglés; sin Screener, VHS ni calidad desconocida; sin catálogo ni enlaces de descarga; orden por idioma; máximo 20 enlaces por calidad e idioma y 10 por idioma. Si cambias tu Peerflix, actualízalo (el configurador de Peerflix muestra estos mismos parámetros en la dirección de la página).
- **PeLis**: su configurador pide un captcha, así que la URL no se puede generar desde el workflow. Para cada amigo, entra en [pelis-addon.com/configure](https://pelis-addon.com/configure), añade AllDebrid con su clave (lo demás por defecto: todas las resoluciones, enlaces no cacheados y los 4 catálogos), pulsa **Generar addon** y pega la URL en `pelis_url`.
- **AIOMetadata** (después de PeLis): entra en [aiometadata.elfhosted.com/configure](https://aiometadata.elfhosted.com/configure), ponlo en castellano y, en los catálogos, usa **Custom Manifest** para importar los 4 de la URL de PeLis **de tu amigo**. Deja activados solo esos 4, guarda con una contraseña y pega la URL en `aiometadata_url`. Técnicamente se podría crear con un script, pero las [normas de ElfHosted](https://docs.elfhosted.com/legal/public-instances/) no permiten el uso automatizado de la instancia pública.
- **Nebula** y **Reborn**: en [Nebula](https://stremio.nebula.dns.army/) y [Reborn](https://stremio.reborn.dns.army/), pega la clave de AllDebrid de tu amigo, pulsa **Crear mi addon** y copia la dirección del addon en `nebula_url` y `reborn_url`. Las dos pasan una verificación de Cloudflare, por eso no se pueden crear desde el workflow.
- **Otras URL con `alldebrid=`** en claro: se cambia la clave por la del destino.
- **Otros addons con una clave o configuración propia** en la URL: según `other_addons`.
- **El resto** se copia tal cual.

Si la cuenta de destino aún no tiene perfiles, se crea el perfil principal.

### 6. MiNuvio (app para el móvil)

App web instalable (PWA) para Android con utilidades para la cuenta de Nuvio. Tiene un menú inferior con estas secciones (para añadir una nueva: una entrada en `SECTIONS` de `minuvio/app.js` y su función de vista):

- **Catálogos**: los catálogos de la pantalla de inicio del perfil elegido, en el mismo orden y con los mismos nombres que en Nuvio. Al tocar un título se abre su ficha (en las series, con el número de temporadas y episodios y si está en emisión o finalizada) con la sección **Ver en** (ver más abajo) y **Añadir a la biblioteca** (del perfil activo). Se añade sin salir de la ficha, y al cerrarla se vuelve al mismo catálogo y posición.
- **Biblioteca**: la biblioteca del perfil activo, en dos filas (Series y Películas). Al tocar un título se abre su ficha con **FilmAffinity** y **Quitar de la biblioteca**.
- **Historial**: recomendaciones a partir de lo visto (**Series para ti** y **Películas para ti**) y lo que ha visto el perfil activo, según el historial que guarda Nuvio.
- **Debrid**: tus descargas de AllDebrid (ver más abajo).
- **Añadir**: añade a la biblioteca del perfil activo una película o serie a partir de su enlace de IMDb, TMDB, FilmAffinity, Trakt, Letterboxd o JustWatch (pegándolo o compartiéndolo), o buscándola por título.
- **Ajustes** (engranaje de la cabecera, o tocando el indicador de perfil): sesión de Nuvio y perfil activo. No ocupa pestaña en el menú inferior.

**Dirección:** https://ezdakit.github.io/Nuvio/

**Instalación:** abre la dirección en Chrome del móvil → menú ⋮ → **Instalar app**. La primera vez pide el email y la contraseña de Nuvio. La contraseña no se guarda: solo la sesión, en el propio móvil.

**Perfil activo:** toda la app trabaja con un único perfil. Se elige justo después de iniciar sesión y se queda guardado hasta que se cambia en **Ajustes → Cambiar de perfil**, que es el único sitio donde se puede cambiar. En el resto de pantallas aparece arriba a la derecha solo como información.

**Catálogos:**

- Lee de Nuvio los addons del perfil (o los del principal, si el perfil tiene "Usar addons principales") y su pantalla de inicio; después pide cada catálogo directamente al addon, como hace la app. **Ver todas ›**, al final del título de cada fila, muestra el catálogo completo, con **Cargar más** si el addon lo admite.
- Solo salen los catálogos de addons visibles en el inicio. Las colecciones (plataformas y géneros) no salen todavía: son búsquedas de TMDB que monta la propia app de Nuvio.
- **Ver en:** en todas las fichas (Catálogos, Biblioteca, Historial y recomendaciones) hay 6 iconos para abrir el título en **IMDb, TMDB, FilmAffinity, Trakt, Letterboxd o JustWatch**, de la mejor forma posible con los datos que se tienen:
  - **IMDb y TMDB:** la ficha exacta (por su ID).
  - **Letterboxd:** la ficha exacta de la película (por el ID de IMDb o TMDB). Solo tiene películas: en las series aparece atenuado y abre su buscador.
  - **Trakt:** su buscador con el ID de IMDb, que devuelve un único resultado (su web nueva no admite enlaces directos por ID).
  - **FilmAffinity:** la ficha directa si Wikidata la conoce. Si no, antes de abrir su buscador con el título en castellano (salta a la ficha cuando solo hay una coincidencia) muestra un aviso: si no aparece, se puede pegar en el buscador de FilmAffinity el título en inglés, que la app copia al portapapeles al pulsar **Abrir FilmAffinity**. Si ambos títulos son iguales, se abre sin aviso.
  - **JustWatch:** su página de búsqueda con el título en español. Esa página ordena por popularidad y a veces no muestra un estreno poco conocido; en ese caso, al tocar su lupa, las sugerencias lo muestran el primero. Útil para ver qué episodios hay en cada plataforma.
  - Android decide si se abre la app del servicio (si está instalada y vinculada a su web) o el navegador.

**Biblioteca:**

- Dos filas, **Series** y **Películas**, con lo último añadido primero y el número de títulos de cada una. Si hay más de 20, **Ver todas ›** muestra la lista completa.
- La ficha de cada título es la misma que en Catálogos (temporadas en las series y botón de FilmAffinity), pero con estas opciones:
  - **Copiar a otro perfil**: se elige el perfil de destino y se añade a su biblioteca; sigue también en la del perfil activo.
  - **Mover a otro perfil**: se elige el destino y, tras confirmar (**Sí, mover**), se añade allí y se quita del perfil activo. Si ya estaba en el destino, solo se quita del activo.
  - **Quitar de la biblioteca**: pide confirmación dentro de la propia ficha (**Sí, quitar**), sin deshacer.
- Para quitar usa la función de Nuvio que borra solo los títulos indicados (`sync_delete_library_items`). Después relee la biblioteca para comprobar que ese título ya no está y que no falta ningún otro; si faltara alguno, lo vuelve a guardar y lo avisa. El título desaparece de la pantalla sin perder la posición.

**Historial:**

- Arriba, dos filas, **Series para ti** y **Películas para ti** (hasta 40 de cada; **Ver todas ›** si hay más de 20): recomendaciones de TMDB combinadas a partir de los 15 títulos vistos más recientes. Cada título suma puntos por aparecer en las recomendaciones de varios de ellos y por salir arriba en cada lista; pesa más lo visto hace menos y las series de las que se han visto más episodios. Se quita lo que ya se ha visto. La ficha indica el motivo («Porque viste «X» y «Y»…»). No se filtra por plataformas.

- Lo visto por el perfil activo según Nuvio (`sync_pull_watched_items`), lo más reciente primero y agrupado por fechas (Hoy, Ayer, Esta semana, y luego por meses). Muestra 40 títulos y **Cargar más**.
- Una entrada por título: las películas con la fecha en que se vieron, y las series con los episodios vistos y el último (por ejemplo, «8 episodios · último T1·E08»).
- Solo se lee el historial guardado en Nuvio. Si un perfil guarda lo visto en Trakt, no se gestiona desde MiNuvio y la pestaña lo avisa.
- Al tocar un título se abre la ficha de siempre (FilmAffinity, temporadas y Añadir a la biblioteca).

**Si te gustó esta… (en todas las fichas):** en las fichas de Catálogos, Biblioteca e Historial hay un botón que muestra, dentro de la misma ficha, las películas o series que recomienda TMDB para ese título (si TMDB no tiene recomendaciones, muestra las similares). Cada una abre su ficha, con un botón para volver a las recomendaciones y de ahí a la ficha original. Al cerrar se vuelve a la pantalla de debajo sin perder la posición.

**Debrid (AllDebrid):**

- **Conectar:** en Ajustes → **Conectar AllDebrid** (o desde la propia pestaña). La app muestra un código; se confirma en la web de AllDebrid y la conexión se completa sola. La clave se guarda **solo en el móvil** (nunca en el código ni en el repo). **Desconectar AllDebrid** la olvida en el móvil; la clave sigue existiendo en alldebrid.com/apikeys hasta que se borre allí.
- **Magnets:** lista de los magnets de la cuenta con estado (en cola, descargando, listo, error), barra de progreso, velocidad y fuentes, y filtros Todos / Activos / Listos / Errores. Se actualiza cada 5 s si hay descargas en marcha (si no, cada 30 s). Al tocar un magnet: **Reintentar** (los que fallaron) y **Borrar** (con confirmación). Avisa cuando te acercas o llegas al límite de 30 magnets activos de AllDebrid.
- **Subir:** pegar uno o varios magnets o hashes, o elegir un **.torrent**. También se puede compartir un magnet o un .torrent desde otra app con **Compartir → MiNuvio**: se abre Debrid con lo recibido y se sube al pulsar **Subir**. Al subir, dice al momento si ya estaba cacheado.
- **Avisos:** la app guarda en el móvil un historial de los magnets de la cuenta (también los que crea Nuvio al elegir un stream no cacheado). Lo que termina (listo o con error) queda **pendiente** hasta pulsar **Visto**: aparece en la tarjeta **Terminados sin ver**, con un contador rojo en la pestaña. Con los avisos activados (Ajustes o la propia pestaña), al abrir la app se notifica lo pendiente y, con la app abierta, lo que termina en el momento; la notificación tiene un botón **Visto**. Lo que ya estaba cacheado al subirlo (listo en menos de un minuto) no se avisa, ni lo que ya había al conectar. Sin servidor: el aviso llega al abrir la app, no con la app cerrada.
- **¿Está cacheado?** Mira si hay algún stream **en castellano** ya cacheado en AllDebrid: ✅ sí; ⏳ hay streams en castellano, pero ninguno cacheado; ❌ no hay ninguno en castellano. **Solo se consulta desde la ficha y al pulsar un botón**: la app nunca pregunta a los addons por su cuenta (el 9-12-2026 PeLis bloqueó la configuración 24 h, también en Nuvio, cuando la Biblioteca se comprobaba sola).
  - **Ficha** (desde cualquier pestaña): **Comprobar si está cacheado**. Muestra los streams en castellano y un botón **Cachear** en los que no lo están, que hace lo mismo que Nuvio al pulsar el stream (llama a la dirección del addon, o sube el hash si el addon lo da), para que luego en Nuvio salga ya cacheado. Si el torrent tiene **0 fuentes**, pide confirmación antes. Lo comprobado se guarda en el móvil y, al volver a la ficha, se muestra sin consultar (con **Ver streams** para cargar la lista y **Volver a comprobar**).
  - **Series:** se muestra la temporada que estás viendo según el historial de Nuvio (o la primera, si no la has empezado; se puede cambiar). **Comprobar si está cacheado (N episodios)** consulta solo los episodios cuyo estado guardado ya no vale: lo cacheado vale 30 días; lo demás, cada vez más tiempo mientras no cambie. Tocar un episodio muestra sus streams. **Cachear** por episodio y **Cachear los que faltan** (salta los de 0 fuentes y no pasa del límite de 30 activos). Lo lanzado con Cachear pasa a ✅ cuando el magnet termina en AllDebrid, sin volver a preguntar al addon.
  - **Biblioteca:** cada póster muestra el estado que se haya comprobado desde su ficha (en series, «⏳ 6/8» de la temporada). No consulta nada.
  - **Buscar por título** (pestaña Debrid): cualquier película o serie, aunque no esté en tu biblioteca.
  - **Pedir en PeLis:** si en la ficha no sale nada en castellano (❌), el botón **Pedir en PeLis** copia el enlace de TMDB y abre la página de solicitudes de PeLis; en series indica si falta la temporada completa o qué episodios. La solicitud se envía en la web de PeLis (pide una verificación de Cloudflare, que MiNuvio no puede hacer por ti).
  - **Seguir lo pedido:** lo que pides queda en la tarjeta **Pedido a PeLis** de la pestaña Debrid. Al tocar uno se abre su ficha para comprobarlo; cuando ya aparece en PeLis, deja de seguirse solo.
  - **Aportar a PeLis:** en un magnet listo de la lista, **Aportar a PeLis** prepara los datos del formulario «Subir» de PeLis: el magnet (con el hash que da AllDebrid), la ficha de TMDB (buscada por el nombre del archivo; se puede cambiar), película o serie con temporada y episodio o pack, calidad y audio deducidos del nombre. El botón principal copia el magnet y luego el enlace de TMDB (con una pausa, para que el historial del portapapeles del teclado, p. ej. el de Gboard, guarde los dos y salga arriba lo primero que pide el formulario) y abre PeLis; cada dato tiene además su botón **Copiar**. Antes de enviarlo, comprueba que el audio es castellano de España. PeLis revisa cada aporte.
  - **Configurar PeLis:** en Ajustes, la tarjeta **PeLis** abre la página de configuración de cada instancia de PeLis instalada en tu perfil de Nuvio (la activa y, si la hay, la de reserva desactivada).
  - **Límite de PeLis:** al recibir demasiadas consultas en poco tiempo, PeLis bloquea la configuración (unos minutos o 24 h). MiNuvio lleva su propia cuenta (como mucho 45 cada 10 minutos) y, si PeLis está en pausa, lo dice en la ficha (con el tiempo que indique PeLis) y muestra lo de los demás addons. La cuenta y el bloqueo van por la dirección de cada instancia del addon: si tienes dos instancias de PeLis en Nuvio (una activa y otra de reserva desactivada) y cambias de una a otra, la nueva no hereda el bloqueo.
  - Reglas: PeLis marca «AD ⚡» lo cacheado y «AD ⏳» lo que no, y todo es en castellano; Peerflix AD marca «[AD+]» lo cacheado, y el castellano es 🇪🇸. Las fuentes salen de «👤 N».

**Añadir:**

- La pantalla muestra los servicios admitidos con su logo (al pulsarlo se abre su web o app): **IMDb, TMDB, FilmAffinity, Trakt, Letterboxd y JustWatch**. Se pega el enlace de la ficha y se pulsa **Añadir**.
- También se puede compartir con **Compartir → MiNuvio**: desde la app del servicio o, si se usa su web, desde el menú del navegador (⋮ → Compartir). En las webs conviene usar siempre el menú del navegador y no los iconos de compartir de la propia página, que suelen ofrecer solo redes sociales (es el caso de IMDb).
- **Buscar por título** busca en TMDB sin necesidad de enlace.
- Si lo que se comparte o se pega es un **texto sin enlace** (por ejemplo, un título), la app lo usa para buscar por título en TMDB y muestra los resultados.
- Cómo se identifica cada enlace:
  - **IMDb y TMDB:** el enlace lleva el ID, así que es exacto. Si se comparte un episodio, se añade la serie.
  - **FilmAffinity:** Wikidata si conoce la ficha; si no, abre el buscador.
  - **Trakt, Letterboxd y JustWatch:** el enlace solo lleva el título (y a veces el año). Si TMDB da una coincidencia clara, va directo a la ficha; si no, abre el buscador con el título ya escrito. Los enlaces cortos de Letterboxd (`boxd.it`) no llevan título: se usa el texto compartido si lo trae; si no, la app lo avisa (indica copiar el enlace largo `letterboxd.com/film/…`) y abre el buscador por título.
- Se abre la misma ficha que en Catálogos, Biblioteca e Historial (con **Ver en**, recomendaciones y **Añadir a la biblioteca** del perfil activo), más **No es este: buscar otro**. Avisa si ya está en la biblioteca y si el título no tiene ID de IMDb.

**Cómo funciona:**

- Todo corre en el móvil, sin servidor propio. GitHub Pages solo sirve los ficheros de `minuvio/`; nada más del repo se publica en esa dirección.
- El título se guarda con la misma función y el mismo formato que la app de Nuvio (`sync_push_library_items`): ID de IMDb, tipo, nombre, póster, fondo, logo, sinopsis, año, nota y géneros.
- Después de añadir, relee la biblioteca para confirmar que el título está. Si faltara algún título que estaba antes, lo vuelve a guardar y lo avisa.
- Solo escribe en la biblioteca de Nuvio (añadir y quitar títulos), nunca en Trakt. Los catálogos, los addons y el historial solo se leen. En AllDebrid solo sube, reintenta o borra magnets cuando se pulsa el botón correspondiente.
- Lleva en el código la clave pública (`anon`) de Nuvio, la misma que usa su web, y una clave de TMDB de una cuenta dedicada a esta app. Ninguna de las dos da acceso a la cuenta sin login.

**Navegación (botón atrás de Android):** las pestañas y las pantallas **Ver todas** tienen su propia dirección (`#/…`). Todo lo que se abre encima (la ficha, las recomendaciones, los avisos y confirmaciones dentro de la ficha, el buscador por título y la elección de perfil en Ajustes) crea su paso en el historial, así que el botón atrás lo cierra en orden: primero la confirmación, luego la ficha, luego vuelve a la lista. Al volver atrás a una pantalla se recupera la posición en la que estaba, y las filas de Catálogos no se vuelven a descargar mientras la app está abierta. Si la app se abre desde **Compartir**, detrás de Añadir queda Catálogos, para que atrás no la cierre.

**Estilo:** un único juego de botones (bloques redondeados con letra gruesa): principal (amarillo), secundario (gris), suave (amarillo tenue, p. ej. Buscar por título), peligro (rojo) y peligro suave (Quitar, Cerrar sesión). Los avisos de cada pantalla salen arriba; los de la ficha, dentro de la propia ficha.

**Actualizaciones:** cualquier cambio en `minuvio/` se publica solo con el workflow **Publicar PWA MiNuvio**, que además pone como versión de la caché el identificador del commit publicado; la app carga siempre la última versión al abrirse. Si cambia el nombre de la app, hay que desinstalarla y volver a instalarla para que Android actualice el menú Compartir.

## Cómo guarda Nuvio la configuración

Esto es útil para saber qué se comparte y qué no:

- **Addons**: por perfil, salvo que el perfil tenga activado "Usar addons principales".
- **Ajustes** (reproductor, selección de fuentes, interfaz…): por perfil **y** por tipo de plataforma (`mobile`, `tv`, `desktop`). Un cambio en el móvil no afecta a la tele.
- **Pantalla de inicio**: por perfil, común a todas las plataformas (`home_catalog_shared`). En la app de TV, un perfil con "Usar addons principales" usa además el orden y los catálogos del perfil principal.
- **Biblioteca, progreso, historial y colecciones**: por perfil.
- **Modo sencillo/avanzado**: solo en la app de TV, por perfil.
- **Color de tema**: por perfil y plataforma, dentro de los ajustes. En la TV cada perfil suele tener uno distinto para reconocerlo de un vistazo.
- **Color y avatar del perfil**: en la tabla de perfiles; el workflow de copiar ajustes no los toca.
