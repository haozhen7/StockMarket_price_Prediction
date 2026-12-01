#!/bin/sh
set -eu

port=${1:-3306}
case "$port" in ''|*[!0-9]*) echo 'MySQL 포트 번호를 입력하세요.' >&2; exit 1 ;; esac
openssl_bin=${OPENSSL_BIN:-openssl}
directory=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)/.local
mkdir -p "$directory"
work=$(mktemp -d "$directory/mysql-ca.XXXXXX")
trap 'rm -rf "$work"' EXIT
certificate="$directory/mysql-ca.pem"

if ! "$openssl_bin" s_client -starttls mysql -connect "127.0.0.1:$port" -showcerts \
    </dev/null >"$work/chain" 2>"$work/error"; then
  echo '로컬 MySQL의 인증서를 가져오지 못했습니다. 포트와 OpenSSL의 MySQL STARTTLS 지원을 확인하세요.' >&2
  exit 1
fi

awk -v leaf="$work/leaf.pem" -v ca="$work/ca.pem" '
  /-----BEGIN CERTIFICATE-----/ { pem = ""; inside = 1 }
  inside { pem = pem $0 "\n" }
  /-----END CERTIFICATE-----/ { if (++n == 1) printf "%s", pem > leaf; inside = 0 }
  END { if (n < 2) exit 1; printf "%s", pem > ca }
' "$work/chain" || { echo '서버 인증서와 CA가 함께 반환되지 않았습니다. 관리자에게 CA PEM 파일을 받아 설정하세요.' >&2; exit 1; }

"$openssl_bin" x509 -noout -ext basicConstraints -in "$work/ca.pem" | grep -q 'CA:TRUE'
"$openssl_bin" verify -CAfile "$work/ca.pem" "$work/leaf.pem" >/dev/null
if [ -f "$certificate" ] && ! cmp -s "$certificate" "$work/ca.pem"; then
  echo '저장한 CA와 현재 CA가 다릅니다. 관리자에게 인증서 교체를 확인하세요.' >&2
  exit 1
fi
if [ ! -f "$certificate" ]; then
  chmod 644 "$work/ca.pem"
  mv "$work/ca.pem" "$certificate"
fi
"$openssl_bin" x509 -noout -fingerprint -sha256 -in "$certificate"
