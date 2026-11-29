$ErrorActionPreference='Stop'
$here=$PSScriptRoot
if (!(Test-Path -LiteralPath (Join-Path $here 'artifacts/drive-preview-extension/manifest.json'))) { throw 'Isolated candidate package not found.' }
$token=Read-Host -AsSecureString 'Paste a DeepSeek API key (input hidden; four synthetic sources, one billed request at most)'
$bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($token)
try {
    $plaintext=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    $plaintext | & node (Join-Path $here 'scripts/drive-preview-browser-check.mjs') --live-deepseek
    $rc=$LASTEXITCODE
} finally {
    $plaintext=$null
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    $token.Dispose()
}
exit $rc
