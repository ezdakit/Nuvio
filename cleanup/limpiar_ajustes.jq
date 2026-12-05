# Limpia los ajustes de UN perfil y plataforma (profile_settings_blobs).
# Entrada: fila con settings_json.features
# --argjson validos ["addonId_tipo_catalogId", ...]  claves de catálogo válidas (formato del hero de TV)
def lang_norm:
  if test("^[A-Za-z]{2}-[A-Za-z0-9]{2,3}$") then (split("-") | .[0] |= ascii_downcase
     | .[1] |= (if test("^[0-9]+$") then . else ascii_upcase end) | join("-"))
  else ascii_downcase end;

.settings_json.features |= (
  # 1. Catálogos del hero que ya no existen
  if (.layout_settings.hero_catalog_keys.value? // null) != null then
    .layout_settings.hero_catalog_keys.value |=
      ((try fromjson catch []) | map(select(. as $k | $validos | index($k) != null)) | tojson)
  else . end
  | if (.layout_settings.hero_catalog_key.value? // null) != null
       and (.layout_settings.hero_catalog_key.value as $k | $validos | index($k) == null) then
      ((.layout_settings.hero_catalog_keys.value // "[]") | fromjson | .[0]) as $primero
      | if $primero then .layout_settings.hero_catalog_key.value = $primero
        else del(.layout_settings.hero_catalog_key) end
    else . end
  # Sin ningún catálogo válido: quitar la selección (igual que hace la app), y la TV
  # vuelve a usar automáticamente los catálogos visibles del inicio
  | if (.layout_settings.hero_catalog_keys.value? // null) == "[]" then
      del(.layout_settings.hero_catalog_keys) | del(.layout_settings.hero_catalog_key)
    else . end
  # 2. Idioma TMDB con mayúsculas/minúsculas normalizadas (es-Es -> es-ES)
  | if (.tmdb_settings.tmdb_language.value? // null) != null then
      .tmdb_settings.tmdb_language.value |= lang_norm
    else . end
)
