<#
.SYNOPSIS
Runs checks, optionally commits and pushes, then deploys the app to Vercel.

.DESCRIPTION
Requires the repository to be linked with Vercel and required environment
variables to be configured locally or in the Vercel project.

.PARAMETER Message
Commit message. Required unless -NoCommit is specified.

.EXAMPLE
.\deploy.ps1 -Message "Add user management"

.EXAMPLE
.\deploy.ps1 -NoCommit -Preview -Yes
#>
[CmdletBinding()]
param(
    [string]$Message,
    [string]$Branch = "main",
    [switch]$SkipChecks,
    [switch]$NoCommit,
    [switch]$Preview,
    [switch]$Yes,
    [switch]$Rules
)

$ErrorActionPreference = "Stop"
$startedAt = Get-Date
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$logPath = Join-Path $scriptRoot "deploy.log"

function Write-Step {
    param([string]$Message, [ConsoleColor]$Color = [ConsoleColor]::Cyan)
    Write-Host "`n==> $Message" -ForegroundColor $Color
    Add-Content -LiteralPath $logPath -Value "[$(Get-Date -Format o)] $Message"
}

function Invoke-Native {
    param(
        [Parameter(Mandatory = $true)][string]$Executable,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [switch]$Quiet
    )

    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $output = & $Executable @Arguments 2>&1
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousErrorActionPreference
    }
    if (-not $Quiet) {
        foreach ($line in $output) {
            Write-Host "$line"
        }
    }
    if ($exitCode -ne 0) {
        throw "Command failed with exit code ${exitCode}: $Executable $($Arguments -join ' ')"
    }
    return $output
}

function Invoke-Vercel {
    param([string[]]$Arguments)
    return Invoke-Native -Executable $script:VercelExecutable `
        -Arguments ($script:VercelPrefix + $Arguments)
}

function Invoke-VercelDeploy {
    param([string[]]$Arguments)

    $stderrPath = [System.IO.Path]::GetTempFileName()
    try {
        $previousErrorActionPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = "Continue"
            $stdout = @(
                & $script:VercelExecutable @($script:VercelPrefix + $Arguments) 2> $stderrPath
            )
            $exitCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $previousErrorActionPreference
        }
        $stderr = Get-Content -LiteralPath $stderrPath -ErrorAction SilentlyContinue

        foreach ($line in $stderr) {
            Write-Host "$line" -ForegroundColor DarkGray
        }

        if ($exitCode -ne 0) {
            throw "Vercel deployment failed with exit code ${exitCode}."
        }

        $deploymentOutput = @(@($stdout) + @($stderr) |
            ForEach-Object { "$_".Trim() } | Where-Object { $_ })
        $deploymentUrl = $null
        foreach ($line in $deploymentOutput) {
            if ($line -match '^\s*Production\s+(https://\S+)') {
                $deploymentUrl = $Matches[1]
                break
            }
        }
        if (-not $deploymentUrl) {
            foreach ($line in $deploymentOutput) {
                if ($line -match '(https://\S+)') {
                    $deploymentUrl = $Matches[1]
                    break
                }
            }
        }
        $parsedUrl = $null
        if (-not [System.Uri]::TryCreate(
            $deploymentUrl,
            [System.UriKind]::Absolute,
            [ref]$parsedUrl
        ) -or $parsedUrl.Scheme -ne "https") {
            throw "Vercel did not return an HTTPS deployment URL on standard output."
        }

        return $deploymentUrl.TrimEnd("/")
    } finally {
        Remove-Item -LiteralPath $stderrPath -Force -ErrorAction SilentlyContinue
    }
}

function Get-StagedPaths {
    $paths = Invoke-Native -Executable $script:GitExecutable `
        -Arguments @("diff", "--cached", "--name-only") -Quiet
    return @($paths | ForEach-Object { "$_".Trim() } | Where-Object { $_ })
}

try {
    Set-Location -LiteralPath $scriptRoot
    Write-Step "Checking required tools and project configuration"

    if (-not $NoCommit -and [string]::IsNullOrWhiteSpace($Message)) {
        throw "-Message is required unless -NoCommit is specified."
    }

    $gitCommand = Get-Command "git" -ErrorAction SilentlyContinue
    $nodeCommand = Get-Command "node.exe" -ErrorAction SilentlyContinue
    $npmCommand = Get-Command "npm.cmd" -ErrorAction SilentlyContinue
    if (-not $gitCommand -or -not $nodeCommand -or -not $npmCommand) {
        throw "Git, Node.js, and npm must be installed and available on PATH."
    }
    $script:GitExecutable = $gitCommand.Source
    $nodeExecutable = $nodeCommand.Source
    $npmExecutable = $npmCommand.Source

    $gitRoot = Invoke-Native -Executable $script:GitExecutable `
        -Arguments @("rev-parse", "--show-toplevel") -Quiet
    if ([System.IO.Path]::GetFullPath("$gitRoot".Trim()) -ne [System.IO.Path]::GetFullPath($scriptRoot)) {
        throw "Run deploy.ps1 from the repository root."
    }

    $vercelCommand = Get-Command "vercel.cmd" -ErrorAction SilentlyContinue
    if ($vercelCommand) {
        $script:VercelExecutable = $vercelCommand.Source
        $script:VercelPrefix = @()
    } else {
        $npxCommand = Get-Command "npx.cmd" -ErrorAction SilentlyContinue
        if (-not $npxCommand) {
            throw "Vercel CLI is unavailable and npx was not found."
        }
        $script:VercelExecutable = $npxCommand.Source
        $script:VercelPrefix = @("--yes", "vercel")
    }

    Invoke-Native -Executable $nodeExecutable -Arguments @("--version") | Out-Null
    Invoke-Native -Executable $npmExecutable -Arguments @("--version") | Out-Null
    Invoke-Vercel -Arguments @("--version") | Out-Null

    if (-not (Test-Path -LiteralPath (Join-Path $scriptRoot ".vercel\project.json"))) {
        throw "This repository is not linked to Vercel. Run 'vercel link' from the repository root."
    }

    $currentBranch = (Invoke-Native -Executable $script:GitExecutable `
        -Arguments @("branch", "--show-current") -Quiet | Select-Object -First 1).ToString().Trim()
    if ($currentBranch -ne $Branch) {
        throw "Current branch '$currentBranch' does not match requested branch '$Branch'."
    }

    Write-Step "Checking required environment variable names without displaying values"
    $examplePath = Join-Path $scriptRoot ".env.example"
    $localPath = Join-Path $scriptRoot ".env.local"
    $requiredKeys = @()
    if (Test-Path -LiteralPath $examplePath) {
        $requiredKeys = @(
            Get-Content -LiteralPath $examplePath |
                Where-Object { $_ -match '^\s*[A-Za-z_][A-Za-z0-9_]*\s*=' } |
                ForEach-Object { ($_ -split '=', 2)[0].Trim() } |
                Where-Object { $_ -notin @("NEXT_PUBLIC_CONTACT_EMAIL", "NEXT_PUBLIC_CONTACT_PHONE") }
        )
    }
    $localKeys = @()
    if (Test-Path -LiteralPath $localPath) {
        $localKeys = @(
            Get-Content -LiteralPath $localPath |
                Where-Object { $_ -match '^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*.+\S' } |
                ForEach-Object { ($_ -split '=', 2)[0].Trim() }
        )
    }
    $vercelEnvironment = Invoke-Vercel -Arguments @("env", "ls") -Quiet
    $vercelEnvironmentText = $vercelEnvironment -join "`n"
    $missingKeys = @(
        $requiredKeys | Where-Object {
            ($_ -notin $localKeys) -and
            ($vercelEnvironmentText -notmatch [regex]::Escape($_))
        }
    )
    if ($missingKeys.Count -gt 0) {
        throw "Required environment variable names are missing locally and in Vercel: $($missingKeys -join ', ')."
    }

    $stagedPaths = Get-StagedPaths
    $secretFilePattern = '(?i)(^|[\\/])\.env(?!\.example$)([^\\/]*$)|(^|[\\/])[^\\/]*(service[-_]?account|firebase-adminsdk)[^\\/]*\.json$'
    $unsafePaths = @($stagedPaths | Where-Object { $_ -match $secretFilePattern })
    if ($unsafePaths.Count -gt 0) {
        throw "Secret-like files are staged. Unstage them before deployment: $($unsafePaths -join ', ')."
    }
    $stagedDiff = Invoke-Native -Executable $script:GitExecutable `
        -Arguments @("diff", "--cached", "--unified=0") -Quiet
    $stagedDiffText = $stagedDiff -join "`n"
    if ($stagedDiffText -match '(?i)-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|private_key"\s*:\s*".{16,}|FIREBASE_PRIVATE_KEY\s*=\s*\S{16,}') {
        throw "A private key or service credential pattern was detected in the staged diff."
    }

    if (-not $SkipChecks) {
        Write-Step "Running project checks"
        $lockStatus = Invoke-Native -Executable $script:GitExecutable `
            -Arguments @("status", "--porcelain", "--", "package-lock.json") -Quiet
        $nodeModulesPath = Join-Path $scriptRoot "node_modules"
        $installedLockPath = Join-Path $nodeModulesPath ".package-lock.json"
        $lockIsNewerThanInstall = $false
        if ((Test-Path -LiteralPath $installedLockPath) -and
            (Test-Path -LiteralPath (Join-Path $scriptRoot "package-lock.json"))) {
            $lockIsNewerThanInstall =
                (Get-Item -LiteralPath (Join-Path $scriptRoot "package-lock.json")).LastWriteTimeUtc -gt
                (Get-Item -LiteralPath $installedLockPath).LastWriteTimeUtc
        }
        if (-not (Test-Path -LiteralPath (Join-Path $scriptRoot "node_modules")) -or
            -not (Test-Path -LiteralPath $installedLockPath) -or
            $lockStatus.Count -gt 0 -or
            $lockIsNewerThanInstall) {
            if (-not (Test-Path -LiteralPath (Join-Path $scriptRoot "package-lock.json"))) {
                throw "package-lock.json is missing; npm ci cannot run."
            }
            Invoke-Native -Executable $npmExecutable -Arguments @("ci")
        }
        Invoke-Native -Executable $npmExecutable -Arguments @("run", "typecheck")
        Invoke-Native -Executable $npmExecutable -Arguments @("run", "lint", "--if-present")
        Invoke-Native -Executable $npmExecutable -Arguments @("test", "--if-present")
        Invoke-Native -Executable $npmExecutable -Arguments @("run", "build")
    } else {
        Write-Step "Skipping checks as requested" -Color Yellow
    }

    if (-not $NoCommit) {
        Write-Step "Staging and committing changes"
        Invoke-Native -Executable $script:GitExecutable -Arguments @("add", "-A")
        $stagedPaths = Get-StagedPaths
        $unsafePaths = @($stagedPaths | Where-Object { $_ -match $secretFilePattern })
        if ($unsafePaths.Count -gt 0) {
            throw "Secret-like files are staged. No commit was created: $($unsafePaths -join ', ')."
        }
        $stagedDiff = Invoke-Native -Executable $script:GitExecutable `
            -Arguments @("diff", "--cached", "--unified=0") -Quiet
        $stagedDiffText = $stagedDiff -join "`n"
        if ($stagedDiffText -match '(?i)-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|private_key"\s*:\s*".{16,}|FIREBASE_PRIVATE_KEY\s*=\s*\S{16,}') {
            throw "A private key or service credential pattern was detected in the staged diff."
        }
        Invoke-Native -Executable $script:GitExecutable -Arguments @("commit", "-m", $Message)
        Invoke-Native -Executable $script:GitExecutable -Arguments @("pull", "--rebase", "origin", $Branch)
        Invoke-Native -Executable $script:GitExecutable -Arguments @("push", "origin", $Branch)
    }

    $commitHash = (Invoke-Native -Executable $script:GitExecutable `
        -Arguments @("rev-parse", "--short", "HEAD") -Quiet | Select-Object -First 1).ToString().Trim()
    $target = if ($Preview) { "preview" } else { "production" }
    Write-Host "`nBranch: $Branch`nCommit: $commitHash`nTarget: $target" -ForegroundColor White
    if (-not $Yes) {
        $prompt = if ($Preview) { "Deploy to PREVIEW? (y/N)" } else { "Deploy to PRODUCTION? (y/N)" }
        $confirmation = Read-Host $prompt
        if ($confirmation -notmatch '(?i)^y(es)?$') {
            Write-Step "Deployment cancelled" -Color Yellow
            exit 0
        }
    }

    if ($Rules) {
        $firebaseCommand = Get-Command "firebase.cmd" -ErrorAction SilentlyContinue
        if (-not $firebaseCommand) {
            Write-Step "Firebase CLI not found; skipping Firestore rules and indexes" -Color Yellow
        } else {
            Write-Step "Deploying Firestore rules and indexes"
            Invoke-Native -Executable $firebaseCommand.Source `
                -Arguments @("deploy", "--only", "firestore:rules,firestore:indexes", "--non-interactive")
        }
    }

    Write-Step "Deploying to Vercel"
    $deployArguments = @("deploy", "--yes")
    if (-not $Preview) {
        $deployArguments += "--prod"
    }
    $deploymentUrl = Invoke-VercelDeploy -Arguments $deployArguments

    Write-Step "Running production smoke tests"
    foreach ($path in @("/", "/login")) {
        $uri = "$deploymentUrl$path"
        $webResponse = Invoke-WebRequest -Uri $uri -Method Get -UseBasicParsing -MaximumRedirection 5
        if ($webResponse.StatusCode -ne 200) {
            throw "Smoke test failed for $uri with HTTP $($webResponse.StatusCode)."
        }
        Write-Host "$uri -> HTTP $($webResponse.StatusCode)" -ForegroundColor Green
        foreach ($headerName in @(
            "Strict-Transport-Security",
            "Content-Security-Policy",
            "X-Content-Type-Options",
            "X-Frame-Options",
            "Referrer-Policy",
            "Permissions-Policy"
        )) {
            if ($webResponse.Headers[$headerName]) {
                Write-Host "  ${headerName}: $($webResponse.Headers[$headerName])"
            }
        }
    }

    $elapsed = (Get-Date) - $startedAt
    Write-Step "Deployment complete: $deploymentUrl" -Color Green
    Write-Host "Final URL: $deploymentUrl`nElapsed: $($elapsed.ToString('hh\:mm\:ss'))" -ForegroundColor Green
    Add-Content -LiteralPath $logPath -Value "[$(Get-Date -Format o)] Completed; branch=$Branch; commit=$commitHash; target=$target; url=$deploymentUrl; elapsed=$($elapsed.ToString())"
} catch {
    $errorMessage = $_.Exception.Message
    Write-Host "`nDeployment failed: $errorMessage" -ForegroundColor Red
    Add-Content -LiteralPath $logPath -Value "[$(Get-Date -Format o)] Failed: $errorMessage"
    exit 1
}
