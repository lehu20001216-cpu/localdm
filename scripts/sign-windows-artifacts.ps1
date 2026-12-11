[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Validate', 'Sign', 'Verify')][string]$Action,
    [string[]]$Path = @()
)

$ErrorActionPreference = 'Stop'

function Get-SignToolPath {
    $configured = $env:LOCALDM_SIGNTOOL_PATH
    if ($configured) {
        if (-not (Test-Path -LiteralPath $configured -PathType Leaf)) { throw 'LOCALDM_SIGNTOOL_PATH does not point to a file.' }
        return (Resolve-Path -LiteralPath $configured).Path
    }

    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    if (Test-Path -LiteralPath $kits) {
        $candidate = Get-ChildItem -LiteralPath $kits -Directory |
            Sort-Object { try { [version]$_.Name } catch { [version]'0.0' } } -Descending |
            ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
            Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
            Select-Object -First 1
        if ($candidate) { return $candidate }
    }

    throw 'SignTool was not found. Install the Windows SDK or set LOCALDM_SIGNTOOL_PATH.'
}

function Get-SigningConfiguration {
    $thumbprint = ($env:LOCALDM_SIGNING_CERT_THUMBPRINT ?? '').Replace(' ', '').ToUpperInvariant()
    $timestampUrl = ($env:LOCALDM_TIMESTAMP_URL ?? '').Trim()
    if ($thumbprint -notmatch '^[A-F0-9]{40,64}$') { throw 'Set LOCALDM_SIGNING_CERT_THUMBPRINT to a trusted code-signing certificate thumbprint.' }
    if (-not [uri]::TryCreate($timestampUrl, [UriKind]::Absolute, [ref]$null) -or
        -not $timestampUrl.StartsWith('https://', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Set LOCALDM_TIMESTAMP_URL to the approved HTTPS timestamp service.'
    }

    $certificate = Get-ChildItem Cert:\CurrentUser\My, Cert:\LocalMachine\My |
        Where-Object { $_.Thumbprint -eq $thumbprint -and $_.HasPrivateKey } |
        Select-Object -First 1
    if (-not $certificate) { throw 'The configured signing certificate with a private key is not installed.' }
    if ($certificate.NotAfter -le (Get-Date)) { throw 'The configured signing certificate has expired.' }
    $eku = $certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } | Select-Object -First 1
    if (-not $eku -or -not ($eku.EnhancedKeyUsages | Where-Object { $_.Value -eq '1.3.6.1.5.5.7.3.3' })) {
        throw 'The configured certificate is not valid for code signing.'
    }

    $chain = [System.Security.Cryptography.X509Certificates.X509Chain]::new()
    try {
        $chain.ChainPolicy.RevocationMode = [System.Security.Cryptography.X509Certificates.X509RevocationMode]::Online
        if (-not $chain.Build($certificate)) { throw 'The configured signing certificate does not chain to a trusted issuer.' }
    }
    finally { $chain.Dispose() }

    return [pscustomobject]@{ Thumbprint = $thumbprint; TimestampUrl = $timestampUrl; Certificate = $certificate }
}

$signTool = Get-SignToolPath
if ($Action -eq 'Validate') {
    $null = Get-SigningConfiguration
    Write-Output $signTool
    exit 0
}

$config = Get-SigningConfiguration
if ($Path.Count -eq 0) { throw 'Provide at least one artifact path.' }

foreach ($artifact in $Path) {
    if (-not (Test-Path -LiteralPath $artifact -PathType Leaf)) { throw "Artifact not found: $artifact" }
    $resolvedArtifact = (Resolve-Path -LiteralPath $artifact).Path
    if ($Action -eq 'Sign') {
        & $signTool sign /sha1 $config.Thumbprint /fd SHA256 /tr $config.TimestampUrl /td SHA256 $resolvedArtifact
        if ($LASTEXITCODE -ne 0) { throw "SignTool sign failed for $resolvedArtifact with exit code $LASTEXITCODE." }
    }

    & $signTool verify /pa /v $resolvedArtifact
    if ($LASTEXITCODE -ne 0) { throw "SignTool verification failed for $resolvedArtifact with exit code $LASTEXITCODE." }
    $signature = Get-AuthenticodeSignature -LiteralPath $resolvedArtifact
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $config.Thumbprint) {
        throw "Artifact signature is invalid or from a different publisher: $resolvedArtifact"
    }
    if (-not $signature.TimeStamperCertificate) { throw "Artifact has no trusted timestamp: $resolvedArtifact" }
}
