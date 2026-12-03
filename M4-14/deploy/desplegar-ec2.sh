#!/usr/bin/env bash
set -euo pipefail

commit="${1:?Falta el SHA a desplegar}"
[[ "$commit" =~ ^[a-f0-9]{40}$ ]]
cargar_imagen="${2:-}"

cd "$HOME/m4-g14"
exec 9>> deploy/.despliegue.lock
flock 9

previous_tag="$(sed -n 's/^IMAGE_TAG=//p' deploy/.env)"
: "${previous_tag:?Falta IMAGE_TAG en deploy/.env}"

limpiar_imagenes_anteriores() {
  local repo=ghcr.io/frre-ds/m4-g14 tags tag imagen contenedores
  tags=$(sudo docker image ls --filter "reference=$repo:*" --format '{{.Tag}}') || return
  while IFS= read -r tag; do
    [[ "$tag" =~ ^[a-f0-9]{40}$ && "$tag" != "$previous_tag" && "$tag" != "$commit" ]] || continue
    imagen="$repo:$tag"
    contenedores=$(sudo docker ps -aq --filter "ancestor=$imagen") || return
    if [[ -z "$contenedores" ]]; then
      sudo docker image rm "$imagen" || echo "No se pudo eliminar la imagen $imagen." >&2
    fi
  done <<< "$tags"
}

if [[ "$cargar_imagen" == --cargar-imagen ]]; then
  limpiar_imagenes_anteriores
fi

git fetch origin main </dev/null
if [[ "$(git rev-parse FETCH_HEAD)" != "$commit" ]]; then
  echo "main avanzó desde $commit; se omite el despliegue de ese commit."
  if [[ "$cargar_imagen" == --cargar-imagen ]]; then
    cat >/dev/null
  fi
  exit 0
fi

if [[ "$cargar_imagen" == --cargar-imagen ]] && ! sudo docker load; then
  echo 'Falló docker load. Espacio e inodos del sistema de archivos de containerd:' >&2
  df -h / /var/lib/containerd >&2 || true
  df -i / /var/lib/containerd >&2 || true
  exit 1
fi

observability_file=deploy/observabilidad/compose.observabilidad.yml
observability_enabled="$(sed -n 's/^OBSERVABILITY_ENABLED=//p' deploy/.env | tail -n 1)"
case "$observability_enabled" in
  true|false|"") ;;
  *) echo "OBSERVABILITY_ENABLED debe ser true o false en deploy/.env." >&2; exit 1 ;;
esac

compose() {
  local -a files=(-f deploy/compose.ambiente.yml)
  if [[ "$observability_enabled" == true && -f "$observability_file" ]]; then
    files+=(-f "$observability_file")
  fi
  sudo env "IMAGE_TAG=$1" docker compose --env-file deploy/.env "${files[@]}" "${@:2}"
}

start_observability() {
  if [[ "$observability_enabled" == true ]]; then
    [[ -f "$observability_file" ]] &&
      compose "$1" config --quiet &&
      compose "$1" up -d --wait --wait-timeout 120 otel-collector promtail grafana
  fi
}

check_observability() {
  if [[ "$observability_enabled" == true ]]; then
    compose "$1" exec -T api wget -T 5 -qO /dev/null http://otel-collector:13133/ </dev/null
  fi
}

previous_commit="$(git rev-parse HEAD)"

git checkout --detach "$commit"
if ! start_observability "$commit" ||
   ! compose "$commit" up -d --no-deps --wait --wait-timeout 90 api ||
   ! compose "$commit" exec -T api wget -T 5 -qO- http://127.0.0.1:3000/health/ready </dev/null ||
   ! curl --fail --silent --show-error --max-time 5 http://127.0.0.1/health/ready ||
   ! check_observability "$commit"; then
  echo "Falló la verificación; se restaura $previous_commit." >&2
  git checkout --detach "$previous_commit"
  compose "$previous_tag" up -d --no-deps --wait --wait-timeout 90 api
  exit 1
fi

# El archivo local conserva la configuración de la base y el puerto público.
sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$commit/" deploy/.env
echo "M4 G14 desplegado en $commit."
