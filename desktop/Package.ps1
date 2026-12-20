# Build locally using the Windows Installer COM API. No installation or live registry edits.
# Invoked by Build.ps1 after compiling the desktop executable.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$WebViewDirectory,
    [switch]$AllowTestPayload,
    [switch]$KeepChecks
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$version='2.8.2'
$productCode='{F2D7B068-6E17-4BDB-82EC-B7CAC5C5D4AF}'
$upgradeCode='{08EBCEA1-D1E1-4044-AD83-FFABAC57B30E}'
$packageCode=[guid]::NewGuid().ToString('B').ToUpperInvariant()
$title='Oyudent Warehouse'
$target=Join-Path $PSScriptRoot 'Oyudent-Warehouse-2.8.2.msi'
$scratch=Join-Path $PSScriptRoot ('msi-check-'+[guid]::NewGuid().ToString('N'))
$msi=Join-Path $scratch 'package.msi'
$cab=Join-Path $scratch 'Warehouse.cab'
$payload=@(
    @{Id='Desktop';Code='{79504700-357E-4308-8C93-7B232CC0FB0D}';Path=(Join-Path $PSScriptRoot 'Oyudent-Warehouse-Desktop.exe');Short='OYWH.EXE'}
    @{Id='Core';Code='{1802E1EB-6FCF-4D54-9276-1A9CF3B650AC}';Path=(Join-Path $WebViewDirectory 'Microsoft.Web.WebView2.Core.dll');Short='WV2CORE.DLL'}
    @{Id='Wpf';Code='{9810EC92-2310-4A0F-B7FB-CDF927036C55}';Path=(Join-Path $WebViewDirectory 'Microsoft.Web.WebView2.Wpf.dll');Short='WV2WPF.DLL'}
    @{Id='Loader';Code='{84DE94A3-D26E-42CC-8AE7-D7847DA1437A}';Path=(Join-Path $WebViewDirectory 'WebView2Loader.dll');Short='WV2LOAD.DLL'}
)
foreach ($p in $payload) {
    $source=Get-Item -LiteralPath $p.Path
    $p.Name=$source.Name
    $p.Size=$source.Length
    $p.Version=$source.VersionInfo.FileVersion
    $p.Hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $p.Path).Hash
    if ($p.Id -eq 'Desktop') {
        if ($p.Version -ne "$version.0") {
            if (!$AllowTestPayload) { throw "Expected desktop version $version.0, found $($p.Version). Use -AllowTestPayload for development only." }
            Write-Warning "Payload is $($p.Version), this is a test MSI only."
        }
    } elseif ($p.Version -ne '1.0.3967.48') { throw "Unexpected WebView2 file version for $($p.Name)" }
}
function Invoke-MsiMethod($obj,[string]$method,[object[]]$values=@()) {
    for ($i=0;$i -lt $values.Length;$i++) { $values[$i]=$values[$i].PSObject.BaseObject }
    $result=$obj.GetType().InvokeMember($method,'InvokeMethod',$null,$obj,$values)
    if ($null -ne $result) { $result }
}
function Get-MsiProperty($obj,[string]$key,[object[]]$indices=@()) {
    $obj.GetType().InvokeMember($key,'GetProperty',$null,$obj,$indices)
}
function Set-MsiProperty($obj,[string]$key,[object[]]$values) {
    $obj.GetType().InvokeMember($key,'SetProperty',$null,$obj,$values)
}
function Add-MsiTable([string]$name,[string]$keys,[string]$columns,[string]$types,[string[]]$rows) {
    $data=@($columns,$types,"$name~$keys")+$rows
    foreach ($row in $rows) {
        if ($row.Split('~').Length -ne $columns.Split('~').Length) { throw "Column count for $name row $row" }
    }
    [IO.File]::WriteAllLines((Join-Path $scratch "$name.idt"),[string[]]($data.Replace('~',"`t")),[Text.Encoding]::ASCII)
    try { Invoke-MsiMethod $db 'Import' @($scratch,"$name.idt") }
    catch { throw "Import $name failed: $($_.Exception.Message)" }
}
function Read-MsiRows([string]$sql) {
    $view=Invoke-MsiMethod $db 'OpenView' @($sql)
    try {
        Invoke-MsiMethod $view 'Execute'
        while ($r=Invoke-MsiMethod $view 'Fetch') {
            $fields=Get-MsiProperty $r 'FieldCount'
            $line=for ($i=1; $i -le $fields; $i++) { Get-MsiProperty $r 'StringData' @($i) }
            $line -join '~'
        }
    } finally { Invoke-MsiMethod $view 'Close' }
}
function Test-MsiRows([string]$sql,[string[]]$expected) {
    $actual=@(Read-MsiRows $sql)
    if (($actual.Count -ne $expected.Count) -or (Compare-Object $actual $expected -CaseSensitive)) {
        throw "Unexpected MSI rows from $sql : $($actual -join ', ')"
    }
}
[void][IO.Directory]::CreateDirectory($scratch)
Push-Location -LiteralPath $scratch
try {
    $ddf=@('.OPTION EXPLICIT','.Set CabinetNameTemplate=Warehouse.cab','.Set DiskDirectoryTemplate=.','.Set MaxDiskSize=0','.Set CompressionType=MSZIP','.Set Cabinet=ON','.Set Compress=ON')
    foreach ($p in $payload) { $ddf+=('"{0}" F_{1}' -f $p.Path,$p.Id) }
    [IO.File]::WriteAllLines((Join-Path $scratch 'package.ddf'),[string[]]$ddf,[Text.Encoding]::Default)
    & "$env:SystemRoot\System32\makecab.exe" /F package.ddf | Select-Object -Last 5 | Out-Host
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $cab)) { throw 'makecab failed.' }
    $installer=New-Object -ComObject WindowsInstaller.Installer
    $db=Invoke-MsiMethod $installer 'OpenDatabase' @($msi,3)
    $summary=Get-MsiProperty $db 'SummaryInformation' @(20)
    $props=@{1=1252;2='Installation Database';3=$title;4='Oyudent';5='Installer';6="Installs $title for the current user.";7='x64;1033';9=$packageCode;14=500;15=10;18='Oyudent Installer Builder';19=2}
    foreach ($item in $props.GetEnumerator()) { Set-MsiProperty $summary 'Property' @($item.Key,$item.Value) }
    Invoke-MsiMethod $summary 'Persist'

    # No ALLUSERS property: use the current user's known folders and registration.
    $properties=@(
        "ProductCode~$productCode","ProductVersion~$version","ProductName~$title",
        'ProductLanguage~1033','Manufacturer~Oyudent',"UpgradeCode~$upgradeCode",
        'INSTALLLEVEL~1','ARPNOMODIFY~1','SecureCustomProperties~PREVIOUSVERSIONS;NEWERVERSION'
    )
    Add-MsiTable Property Property 'Property~Value' 's72~l0' $properties
    Add-MsiTable Upgrade 'UpgradeCode~VersionMin~VersionMax~Language~Attributes' 'UpgradeCode~VersionMin~VersionMax~Language~Attributes~Remove~ActionProperty' 's38~S20~S20~S255~i4~S255~s72' @(
        "$upgradeCode~0.0.0~$version~~257~~PREVIOUSVERSIONS","$upgradeCode~$version~~~2~~NEWERVERSION"
    )
    Add-MsiTable LaunchCondition Condition 'Condition~Description' 's255~l255' @(
        'Installed OR VersionNT64~This application requires 64-bit Windows.',
        'Installed OR NOT NEWERVERSION~A newer version of Oyudent Warehouse is already installed.',
        'Installed OR NOT ALLUSERS~Install Oyudent Warehouse for the current user.'
    )
    $directories=@(
        'TARGETDIR~~SourceDir','LocalAppDataFolder~TARGETDIR~.','ProgramsDir~LocalAppDataFolder~Programs',
        "INSTALLFOLDER~ProgramsDir~OYWH|$title",'ProgramMenuFolder~TARGETDIR~.','DesktopFolder~TARGETDIR~.'
    )
    Add-MsiTable Directory Directory 'Directory~Directory_Parent~DefaultDir' 's72~S72~l255' $directories
    Add-MsiTable Feature Feature 'Feature~Feature_Parent~Title~Description~Display~Level~Directory_~Attributes' 's38~S38~L64~L255~I2~i2~S72~i2' @(
        "Main~~$title~Warehouse desktop application~1~1~INSTALLFOLDER~0"
    )
    $components=@()
    $features=@()
    $registry=@()
    $files=@()
    $seq=0
    # HKCU key paths are per user. Only these installer markers are removed on uninstall.
    foreach ($p in $payload) {
        $id=$p.Id
        $seq++
        $components+="C_$id~$($p.Code)~INSTALLFOLDER~260~~R_$id"
        $features+="Main~C_$id"
        $registry+="R_$id~1~Software\Oyudent\WarehouseDesktop\Setup~$id~[ProductVersion]~C_$id"
        $files+="F_$id~C_$id~$($p.Short)|$($p.Name)~$($p.Size)~$($p.Version)~~16384~$seq"
    }
    Add-MsiTable Component Component 'Component~ComponentId~Directory_~Attributes~Condition~KeyPath' 's72~S38~s72~i2~S255~S72' $components
    Add-MsiTable FeatureComponents 'Feature_~Component_' 'Feature_~Component_' 's38~s72' $features
    Add-MsiTable Registry Registry 'Registry~Root~Key~Name~Value~Component_' 's72~i2~l255~L255~L0~s72' $registry
    Add-MsiTable File File 'File~Component_~FileName~FileSize~Version~Language~Attributes~Sequence' 's72~s72~l255~i4~S72~S20~I2~i2' $files
    Add-MsiTable Media DiskId 'DiskId~LastSequence~DiskPrompt~Cabinet~VolumeLabel~Source' 'i2~i2~L64~S255~S32~S72' @('1~4~~#Warehouse.cab~~')
    Add-MsiTable RemoveFile FileKey 'FileKey~Component_~FileName~DirProperty~InstallMode' 's72~s72~L255~s72~i2' @('EmptyAppDir~C_Desktop~~INSTALLFOLDER~2')
    $shortcuts=@(
        "DesktopShortcut~DesktopFolder~OYWH|$title~C_Desktop~[#F_Desktop]~~$title~~~~1~INSTALLFOLDER~~~~",
        "MenuShortcut~ProgramMenuFolder~OYWH|$title~C_Desktop~[#F_Desktop]~~$title~~~~1~INSTALLFOLDER~~~~"
    )
    Add-MsiTable Shortcut Shortcut 'Shortcut~Directory_~Name~Component_~Target~Arguments~Description~Hotkey~Icon_~IconIndex~ShowCmd~WkDir~DisplayResourceDLL~DisplayResourceId~DescriptionResourceDLL~DescriptionResourceId' 's72~s72~l128~s72~s72~S255~L255~I2~S72~I2~I2~S72~S255~I2~S255~I2' $shortcuts
    $costing=@('FindRelatedProducts~~25','LaunchConditions~~100','ValidateProductID~~700','CostInitialize~~800','FileCost~~900','CostFinalize~~1000','MigrateFeatureStates~~1200')
    $actions=$costing+@(
        'InstallValidate~~1400','InstallInitialize~~1500','RemoveExistingProducts~~1510','ProcessComponents~~1600','UnpublishFeatures~~1800',
        'RemoveRegistryValues~~2600','RemoveShortcuts~~3200','RemoveFiles~~3500','RemoveFolders~~3600','CreateFolders~~3700','InstallFiles~~4000',
        'CreateShortcuts~~4500','WriteRegistryValues~~5000','RegisterUser~~6000','RegisterProduct~~6100','PublishFeatures~~6300','PublishProduct~~6400','InstallFinalize~~6600'
    )
    Add-MsiTable InstallExecuteSequence Action 'Action~Condition~Sequence' 's72~S255~I2' $actions
    Add-MsiTable InstallUISequence Action 'Action~Condition~Sequence' 's72~S255~I2' ($costing+@('ExecuteAction~~1300'))
    $view=Invoke-MsiMethod $db 'OpenView' @('INSERT INTO `_Streams` (`Name`, `Data`) VALUES (?, ?)')
    $record=Invoke-MsiMethod $installer 'CreateRecord' @(2)
    Set-MsiProperty $record 'StringData' @(1,'Warehouse.cab')
    Invoke-MsiMethod $record 'SetStream' @(2,$cab)
    Invoke-MsiMethod $view 'Execute' @($record)
    Invoke-MsiMethod $view 'Close'
    Invoke-MsiMethod $db 'Commit'
    foreach ($o in @($record,$view,$summary,$db)) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) }

    # Re-open read-only and check the actual tables and compressed stream in the MSI.
    $db=Invoke-MsiMethod $installer 'OpenDatabase' @($msi,0)
    $summary=Get-MsiProperty $db 'SummaryInformation' @(0)
    foreach ($n in @(7,9,14,15)) {
        if ((Get-MsiProperty $summary 'Property' @($n)) -ne $props[$n]) { throw "Summary property $n mismatch" }
    }
    Test-MsiRows 'SELECT * FROM `Property`' $properties
    Test-MsiRows 'SELECT * FROM `File`' $files
    Test-MsiRows 'SELECT * FROM `Directory`' $directories
    Test-MsiRows 'SELECT * FROM `Component`' $components
    Test-MsiRows 'SELECT * FROM `Registry`' $registry
    Test-MsiRows 'SELECT * FROM `FeatureComponents`' $features
    Test-MsiRows 'SELECT * FROM `Shortcut`' $shortcuts
    Test-MsiRows 'SELECT * FROM `InstallExecuteSequence`' $actions
    Test-MsiRows 'SELECT `Cabinet` FROM `Media`' @('#Warehouse.cab')
    if (@(Read-MsiRows 'SELECT `Name` FROM `_Tables` WHERE `Name`=''CustomAction''').Count) { throw 'Unexpected custom actions.' }
    $view=Invoke-MsiMethod $db 'OpenView' @('SELECT `Data` FROM `_Streams` WHERE `Name`=''Warehouse.cab''')
    Invoke-MsiMethod $view 'Execute'
    $record=Invoke-MsiMethod $view 'Fetch'
    $length=Get-MsiProperty $record 'DataSize' @(1)
    if ($length -ne (Get-Item -LiteralPath $cab).Length) { throw 'Cabinet size mismatch.' }
    $embedded=Join-Path $scratch 'embedded.cab'
    $raw=$record.GetType().InvokeMember('ReadStream','InvokeMethod',$null,$record,@(1,[int]$length,1))
    [IO.File]::WriteAllBytes($embedded,[Text.Encoding]::GetEncoding(28591).GetBytes($raw))
    Invoke-MsiMethod $view 'Close'
    foreach ($o in @($record,$view,$summary,$db)) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) }
    if ((Get-FileHash $embedded).Hash -ne (Get-FileHash $cab).Hash) { throw 'Cabinet checksum mismatch.' }
    $expanded=Join-Path $scratch 'expanded'
    [void][IO.Directory]::CreateDirectory($expanded)
    & "$env:SystemRoot\System32\expand.exe" $embedded '-F:*' $expanded | Out-Host
    if ($LASTEXITCODE -ne 0 -or @(Get-ChildItem -LiteralPath $expanded -File).Count -ne $payload.Count) { throw 'Cabinet expansion failed.' }
    foreach ($p in $payload) {
        $out=Join-Path $expanded ('F_'+$p.Id)
        if ((Get-FileHash -LiteralPath $out).Hash -ne $p.Hash) { throw "Checksum mismatch for $($p.Name)." }
        Write-Host "Verified $($p.Name) $($p.Version) $($p.Hash)"
    }
    # Flag 1 opens the package in read-only safe mode. Plan file locations only.
    Set-MsiProperty $installer 'UILevel' @(2)
    $session=Invoke-MsiMethod $installer 'OpenPackage' @($msi,1)
    try {
        foreach ($action in @('CostInitialize','FileCost','CostFinalize')) {
            if ((Invoke-MsiMethod $session 'DoAction' @($action)) -ne 1) { throw "MSI costing failed: $action" }
        }
        $local=Get-MsiProperty $session 'Property' @('LocalAppDataFolder')
        $folder=Get-MsiProperty $session 'Property' @('INSTALLFOLDER')
        if (!$local -or $folder -ne (Join-Path $local "Programs\$title\")) { throw 'Unexpected install directory.' }
        if ((Get-MsiProperty $session 'Property' @('ALLUSERS'))) { throw 'Unexpected all-users installation.' }
        if ((Get-MsiProperty $session 'FeatureRequestState' @('Main')) -ne 3) { throw 'Application is not set for local installation.' }
        foreach ($prop in @('ProgramMenuFolder','DesktopFolder')) {
            if (!(Get-MsiProperty $session 'Property' @($prop))) { throw "Shortcut location did not resolve: $prop" }
        }
        Write-Host 'MSI safe-mode planning passed. Per-user program and shortcut locations resolved.'
    } finally {
        foreach ($o in @($session,$installer)) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) }
    }
    Copy-Item -LiteralPath $msi -Destination $target -Force
    Write-Host "Verified x64 per-user $title $version. Product $productCode, package $packageCode."
    Get-FileHash -LiteralPath $target -Algorithm SHA256 | Format-List
} finally {
    Pop-Location
    if ($KeepChecks) { Write-Host "Check files: $scratch" }
    else {
        $resolved=(Resolve-Path -LiteralPath $scratch).ProviderPath
        if ((Split-Path -Parent $resolved) -eq $PSScriptRoot -and (Split-Path -Leaf $resolved) -match '^msi-check-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
