#requires -Version 7.2
[CmdletBinding()]
param(
    [string]$WebViewDirectory,
    [switch]$CheckDesktop
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw 'Build using 64-bit PowerShell 7 on Windows.' }
$version='1.0.3967.48'
$cache=Join-Path $PSScriptRoot '.cache'
$project=Split-Path -Parent $PSScriptRoot
$root=Join-Path $project 'app'
$zip=Join-Path $cache 'Warehouse.zip'
[void][IO.Directory]::CreateDirectory($cache)
if (!$WebViewDirectory) {
    $nuget=(Get-Command nuget.exe -CommandType Application).Source
    & $nuget install Microsoft.Web.WebView2 -Version $version -NonInteractive -DirectDownload -OutputDirectory $cache -Source https://api.nuget.org/v3/index.json
    if ($LASTEXITCODE -ne 0) { throw 'Failed to restore the WebView2 SDK.' }
    $sdk=Join-Path $cache "Microsoft.Web.WebView2.$version"
    $managed=Get-ChildItem -Path "$sdk\lib\net4*\Microsoft.Web.WebView2.Wpf.dll" -File | Sort-Object FullName -Descending | Select-Object -First 1
    if (!$managed) { throw 'The SDK is missing .NET Framework assemblies.' }
    $WebViewDirectory=Join-Path $cache 'WebView-x64'
    [void][IO.Directory]::CreateDirectory($WebViewDirectory)
    foreach ($item in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.Wpf.dll') {
        Copy-Item -LiteralPath (Join-Path $managed.DirectoryName $item) -Destination $WebViewDirectory -Force
    }
    Copy-Item -LiteralPath "$sdk\runtimes\win-x64\native\WebView2Loader.dll" -Destination $WebViewDirectory -Force
}
$d=(Resolve-Path -LiteralPath $WebViewDirectory).Path
foreach ($name in 'Microsoft.Web.WebView2.Wpf.dll','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll') {
    $lib=Get-Item -LiteralPath (Join-Path $d $name)
    if ($lib.VersionInfo.FileVersion -ne $version) { throw "Expected SDK $version for $name" }
}
# Explicit source allowlist. Never recurse into Product-data, runtime, backups or tests.
$stream=[IO.File]::Create($zip)
$archive=[IO.Compression.ZipArchive]::new($stream,'Create')
try {
    foreach($prefix in '','public/'){
        $folder=if ($prefix){Join-Path $root $prefix}else{$root}
        if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Linked source folder'}
        foreach($file in (Get-ChildItem -LiteralPath $folder -File | Sort-Object Name)) {
            $extensions=if ($prefix){'.js','.html','.css'}else{'.mjs','.py','.cmd'}
            if ($file.Extension -notin $extensions -and $file.Name -ne 'README.txt'){continue}
            if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked source file'}
            $path='Oyudent-Warehouse-Agent-v2/'+$prefix+$file.Name
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file.FullName,$path)
        }
    }
}finally{$archive.Dispose();$stream.Dispose()}
$fx=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$wpf=Join-Path $fx 'WPF'
Push-Location -LiteralPath $PSScriptRoot
try {
    $build=@(
        '/codepage:65001','/nologo','/platform:x64','/optimize+','/langversion:5',
        '/r:System.IO.Compression.dll',"/r:$wpf\PresentationFramework.dll","/r:$wpf\PresentationCore.dll",
        "/r:$wpf\WindowsBase.dll",'/r:System.Xaml.dll','/r:System.Web.Extensions.dll',
        "/r:$d\Microsoft.Web.WebView2.Core.dll","/r:$d\Microsoft.Web.WebView2.Wpf.dll",
        '/resource:.cache\Warehouse.zip,Warehouse.zip','/resource:DesktopShell.xaml,Shell.xaml','/win32icon:Warehouse.ico',
        'SourceBrowser.cs','Payload.cs','Desktop.cs','DesktopChecks.cs','DesktopServer.cs','Embedded.cs'
    )
    & "$fx\csc.exe" /target:winexe /out:Oyudent-Warehouse-Desktop.exe @build
    if ($LASTEXITCODE -ne 0){ throw 'Desktop compilation failed.' }
    if ($CheckDesktop) {
        & "$fx\csc.exe" /target:exe /out:.cache\Check.exe @build
        if ($LASTEXITCODE -ne 0){throw 'Desktop check compilation failed.'}
        foreach ($name in 'Microsoft.Web.WebView2.Wpf.dll','Microsoft.Web.WebView2.Core.dll','WebView2Loader.dll') {
            Copy-Item -LiteralPath (Join-Path $d $name) -Destination $cache -Force
        }
        & "$cache\Check.exe" --check
        if ($LASTEXITCODE -ne 0){throw 'Desktop check failed.'}
    }
    & "$PSScriptRoot\Package.ps1" -WebViewDirectory $d
}finally{ Pop-Location }

