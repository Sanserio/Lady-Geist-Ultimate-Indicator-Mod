# Geist Ult Aura (standalone):  build.ps1 [-DebugBox] [-Diag] [-Install]
#   Compiles the CSDK addon "geistaura" (junction -> .\csdk) and packs .\GeistUltAura.vpk.
#   It hooks citadel_status_effect.vxml (the status-icon row inside every health bar), NOT
#   unit_status_overlay_v2.vxml, so it works with the vanilla HUD and with health-bar mods.
#   -Install copies it to addons\pak90_dir.vpk (unmanaged, far above the mod manager's slots; close the game first)
#   -DebugBox: aura on every hero + text box.  -Diag: outlines the boxes around Geist's aura.
#   -Intense: the "more glaring" version -> .\GeistUltAura_Intense.vpk (brighter textures via GA_INTENSITY,
#             geist_aura_intense_overrides.vcss appended to the stylesheet). Normal sources are restored afterwards.
param([switch]$DebugBox, [switch]$Diag, [switch]$Intense, [switch]$Install)
$ErrorActionPreference = 'Stop'
$w = 'F:\DeadlockModding_work\geistaura'
$rc = 'E:\Reduced_CSDK_12\Reduced_CSDK_12\game\bin\win64\resourcecompiler.exe'
$src = 'E:\Reduced_CSDK_12\Reduced_CSDK_12\content\citadel_addons\geistaura'
$game = "$w\csdk\game"
$stage = "$w\stage"
$out = if ($Intense) { "$w\GeistUltAura_Intense.vpk" } else { "$w\GeistUltAura.vpk" }
$imgDir = "$w\csdk\content\panorama\images\geistaura"
$css = "$w\csdk\content\panorama\styles\geistaura\geist_aura.vcss"
$cssText = [IO.File]::ReadAllText($css)
$addon = 'G:\SteamLibrary\steamapps\common\Deadlock\game\citadel\addons\pak90_dir.vpk'
$textures = 'aura_body', 'aura_flames_a', 'aura_flames_b', 'aura_wisp', 'aura_spark', 'aura_ring', 'aura_glow', 'aura_mask'

$js = "$w\csdk\content\panorama\scripts\geistaura\geist_aura.js"
$jsText = [IO.File]::ReadAllText($js)
$utf8 = New-Object Text.UTF8Encoding($false)
try {
    $t2 = $jsText
    if ($DebugBox) { $t2 = $t2.Replace('var DEBUG = false;', 'var DEBUG = true;') }
    if ($Diag) { $t2 = $t2.Replace('var DIAG = false;', 'var DIAG = true;') }
    if ($t2 -ne $jsText) { [IO.File]::WriteAllText($js, $t2, $utf8) }
    $env:GA_INTENSITY = if ($Intense) { "1.7" } else { "1.0" }
    python -W ignore "$w\tools\make_textures.py" $imgDir | Out-Null
    if ($Intense) { [IO.File]::WriteAllText($css, $cssText + [IO.File]::ReadAllText("$w\csdk\content\panorama\styles\geistaura\geist_aura_intense_overrides.vcss"), $utf8) }
    if (Test-Path $game) { Get-ChildItem $game | Remove-Item -Recurse -Force }
    & $rc -danger_mode_ignore_schema_mismatches -f -i "$src\panorama\geistaura_images.vdata" | Out-Null
    foreach ($n in $textures) { if (-not (Test-Path "$game\panorama\images\geistaura\${n}_png.vtex_c")) { throw "texture did not compile: $n" } }
    foreach ($rel in 'panorama\styles\geistaura\geist_aura.vcss', 'panorama\scripts\geistaura\geist_aura.js',
                     'panorama\layout\geistaura\geist_aura_fx.xml', 'panorama\layout\citadel_status_effect.xml') {
        $r = & $rc -danger_mode_ignore_schema_mismatches -f -i "$src\$rel" | Where-Object { $_ -match 'compiled' }
        if ($r -notmatch 'OK: \d+ compiled, 0 failed') { throw "compile failed: $rel -> $r" }
    }
} finally {
    if ($DebugBox -or $Diag) { [IO.File]::WriteAllText($js, $jsText, $utf8) }
    [IO.File]::WriteAllText($css, $cssText, $utf8)
    if ($Intense) { $env:GA_INTENSITY = "1.0"; python -W ignore "$w\tools\make_textures.py" $imgDir | Out-Null }
    Remove-Item env:GA_INTENSITY -ErrorAction SilentlyContinue
}

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$files = @('panorama\styles\geistaura\geist_aura.vcss_c', 'panorama\scripts\geistaura\geist_aura.vjs_c',
           'panorama\layout\geistaura\geist_aura_fx.vxml_c', 'panorama\layout\citadel_status_effect.vxml_c') +
         ($textures | ForEach-Object { "panorama\images\geistaura\${_}_png.vtex_c" })
foreach ($rel in $files) {
    $d = Join-Path $stage (Split-Path $rel)
    New-Item -ItemType Directory -Force $d | Out-Null
    Copy-Item "$game\$rel" $d -Force
}
python -I -c "import vpk,sys; vpk.new(sys.argv[1]).save(sys.argv[2]); p=vpk.open(sys.argv[2]); n=sorted(p); print(len(n),'files; crc ok', all(p.get_file(x).verify() for x in n))" $stage $out
if ($Install) {
    if (Get-Process -Name deadlock -ErrorAction SilentlyContinue) { throw 'Deadlock is running; close it first' }
    Copy-Item $out $addon -Force
    'installed as addons\pak90_dir.vpk'
}
