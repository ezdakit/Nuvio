# Limpia la configuración de la pantalla de inicio de UN perfil y plataforma.
# Entrada: fila de home_catalog_settings ({settings_json:{items:[...]}, ...})
# --argjson validos  ["addonId:tipo:catalogId", ...]  catálogos que existen en los addons instalados
# --argjson colecciones [{id, pinToTop}, ...]          colecciones que existen, en su orden
#
# Todas las entradas salen con su "key", como las guarda la app móvil (colección -> collection_<id>,
# catálogo -> addon:tipo:id). Si no viene (la app de TV guarda las entradas sin ese campo) se calcula.
def ckey:
  if (.key // "") != "" then .key
  elif .is_collection then "collection_" + (.collection_id // "")
  else "\(.addon_id // ""):\(.type // ""):\(.catalog_id // "")" end;

($colecciones | map(select(.pinToTop == true) | .id)) as $fijadas
| .settings_json.items |= (
    (map(.collection_id // "") | map(select(. != ""))) as $presentes
    | . + [ $colecciones[] | select(.id as $id | $presentes | index($id) | not)
            | {addon_id:"", catalog_id:"", collection_id:.id, custom_title:"", enabled:true,
               is_collection:true, key:("collection_" + .id), order:999999, type:""} ]
    | to_entries | map(.value + {_i: .key})
    | map(select(
        if .is_collection then (.collection_id as $c | $colecciones | any(.id == $c))
        else (ckey as $k | $validos | index($k) != null) end))
    | sort_by(
        (.collection_id // "") as $c
        | ($fijadas | index($c)) as $f
        | [ (if .is_collection and $f != null then 0 else 1 end),
            (if $f != null then $f else (.order // 999999) end),
            ._i ])
    | to_entries | map(.key as $n | .value | del(._i) | .order = $n | .key = ckey)
  )
