#!/usr/bin/env bash
# Erzeugt den geheimen Schlüssel, mit dem die Android-App für die Stores unterschrieben wird.
# Einmal ausführen (Mac, Linux oder Git Bash) und den Ordner danach sicher aufheben:
#   bash scripts/android-schluessel.sh [Ordner]
set -euo pipefail
dir="${1:-$HOME/Sonocrate-Schluessel}"
if [ -e "$dir/sonocrate.p12" ]; then
  echo "In $dir liegt schon ein Schlüssel. Er wird nicht überschrieben." >&2
  exit 1
fi
umask 077
mkdir -p "$dir"
password="$(openssl rand -hex 24)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# 30 Jahre gültig: Ist er abgelaufen oder weg, lässt sich die App in den Stores nie wieder aktualisieren.
MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:4096 -sha256 -days 10950 -nodes -subj "/CN=Sonocrate" -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
PASS="$password" openssl pkcs12 -export -name sonocrate -inkey "$work/key.pem" -in "$work/cert.pem" -out "$dir/sonocrate.p12" -passout env:PASS
printf '%s\n' "$password" > "$dir/passwort.txt"
openssl base64 -A -in "$dir/sonocrate.p12" > "$dir/ANDROID_KEY.txt"

echo "Fertig. Der Schlüssel liegt in: $dir"
echo
echo "Bei GitHub unter Settings > Secrets and variables > Actions zwei Secrets anlegen:"
echo "  ANDROID_KEY            Inhalt von ANDROID_KEY.txt"
echo "  ANDROID_KEY_PASSWORD   Inhalt von passwort.txt"
echo
echo "Den Ordner zusätzlich an einem zweiten Ort sichern und niemandem schicken."
