#!/bin/sh
# Rebuilds the certificates of RevocationTest: two CAs, leaves with and without an OCSP address and a
# CRL that revokes two of them. The addresses point at the closed discard port of the loopback, so
# nothing is ever fetched. No private key is kept.
set -eu
out=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
: > index.txt
echo 01 > crlnumber
cat > ca.cnf <<'CNF'
[ ca ]
default_ca = test
[ test ]
database = index.txt
crlnumber = crlnumber
default_md = sha256
default_crl_days = 36500
[ req ]
distinguished_name = name
[ name ]
[ authority ]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
[ crl_only ]
basicConstraints = CA:FALSE
crlDistributionPoints = URI:http://127.0.0.1:9/ca.crl
authorityKeyIdentifier = keyid
[ with_ocsp ]
basicConstraints = CA:FALSE
crlDistributionPoints = URI:http://127.0.0.1:9/ca.crl
authorityInfoAccess = OCSP;URI:http://127.0.0.1:9/ocsp
authorityKeyIdentifier = keyid
CNF
key() { openssl genrsa -out "$1.key" 2048 2>/dev/null; }
authority() {
  key "$1"
  openssl req -x509 -new -key "$1.key" -days 36500 -subj "/CN=$2" -config ca.cnf -extensions authority -out "$out/$1.pem"
}
leaf() {
  key "$1"
  openssl req -new -key "$1.key" -subj "/CN=$1.test" -config ca.cnf -out "$1.csr"
  openssl x509 -req -in "$1.csr" -CA "$out/ca.pem" -CAkey ca.key -set_serial "$3" -days 36500 \
    -extfile ca.cnf -extensions "$2" -out "$out/$1.pem" 2>/dev/null
}
authority ca "Amby test CA"
authority other-ca "Amby other test CA"
leaf crl-only crl_only 101
leaf revoked-crl-only crl_only 102
leaf with-ocsp with_ocsp 103
leaf revoked-with-ocsp with_ocsp 104
# Addresses of their own: the platform caches a CRL, and a failure to fetch one, by its address.
for name in silent late; do
  printf '[ own ]\nbasicConstraints = CA:FALSE\ncrlDistributionPoints = URI:http://127.0.0.1:9/%s.crl\nauthorityKeyIdentifier = keyid\n' "$name" > "$name.ext"
done
own_leaf() {
  key "$1"
  openssl req -new -key "$1.key" -subj "/CN=$1.test" -config ca.cnf -out "$1.csr"
  openssl x509 -req -in "$1.csr" -CA "$out/ca.pem" -CAkey ca.key -set_serial "$3" -days 36500 \
    -extfile "$2.ext" -extensions own -out "$out/$1.pem" 2>/dev/null
}
own_leaf silent silent 105
own_leaf revoked-late late 106
for name in revoked-crl-only revoked-with-ocsp revoked-late; do
  openssl ca -config ca.cnf -cert "$out/ca.pem" -keyfile ca.key -revoke "$out/$name.pem" 2>/dev/null
done
openssl ca -config ca.cnf -cert "$out/ca.pem" -keyfile ca.key -gencrl -out "$out/ca.crl" 2>/dev/null
