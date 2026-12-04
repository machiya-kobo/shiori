# Sourced by install-mac.sh and deploy-device.sh after they read local.env.
#
# With SHIORI_ASC_KEY_ID, SHIORI_ASC_ISSUER_ID and SHIORI_ASC_KEY_COMMAND set
# (local.env), xcodebuild signs in to Apple with an App Store Connect API key
# instead of the account in Xcode → Settings → Accounts, so a build doesn't
# stop when Xcode drops that sign-in. The command prints the key's .p8 (for
# example from a password manager); the key is written to a private temporary
# folder for this build only and removed when the script exits.
# Unset, ASC_AUTH is empty and Xcode's own account is used.
ASC_AUTH=()
if [[ -n "${SHIORI_ASC_KEY_ID:-}" && -n "${SHIORI_ASC_ISSUER_ID:-}" && -n "${SHIORI_ASC_KEY_COMMAND:-}" ]]; then
  ASC_DIR=$(mktemp -d "${TMPDIR:-/tmp}/shiori-asc.XXXXXX")
  chmod 700 "$ASC_DIR"
  trap 'rm -rf "$ASC_DIR"' EXIT
  ASC_KEY="$ASC_DIR/AuthKey_${SHIORI_ASC_KEY_ID}.p8"
  if ! (umask 077; eval "$SHIORI_ASC_KEY_COMMAND" > "$ASC_KEY") || ! grep -q "BEGIN PRIVATE KEY" "$ASC_KEY"; then
    echo "error: SHIORI_ASC_KEY_COMMAND didn't print an App Store Connect API key (.p8)" >&2
    exit 1
  fi
  ASC_AUTH=(-authenticationKeyPath "$ASC_KEY" -authenticationKeyID "$SHIORI_ASC_KEY_ID"
            -authenticationKeyIssuerID "$SHIORI_ASC_ISSUER_ID")
  echo "→ Signing in to Apple with API key $SHIORI_ASC_KEY_ID"
fi
