# Escanea juegos (Epic, Steam, Riot) y programas del menu Inicio. Genera detectados.js, lista.json e iconos
param($Salida)
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class IconoGrande {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr bmp); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
  [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public short bmPlanes, bmBitsPixel; public IntPtr bmBits; }
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)]
  static extern void SHCreateItemFromParsingName(string ruta, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory f);
  [DllImport("gdi32.dll")] static extern int GetObject(IntPtr h, int c, ref BITMAP b);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  public static Bitmap Recortar(Bitmap b) {
    int w = b.Width, h = b.Height, x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { if (b.GetPixel(x, y).A > 70) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    if (x1 < 0) return b;
    int cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    if (cw >= w - 4 && ch >= h - 4) return b;
    int lado = Math.Max(cw, ch);
    Bitmap r = new Bitmap(256, 256, PixelFormat.Format32bppArgb);
    using (Graphics g = Graphics.FromImage(r)) {
      g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
      g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
      float esc = 256f / lado; float dw = cw * esc, dh = ch * esc;
      g.DrawImage(b, new RectangleF((256 - dw) / 2f, (256 - dh) / 2f, dw, dh), new RectangleF(x0, y0, cw, ch), GraphicsUnit.Pixel);
    }
    b.Dispose(); return r;
  }
  public static Bitmap Obtener(string ruta, int px) {
    IShellItemImageFactory f;
    SHCreateItemFromParsingName(ruta, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
    SIZE sz = new SIZE(); sz.cx = px; sz.cy = px;
    IntPtr h; if (f.GetImage(sz, 0x4, out h) != 0 || h == IntPtr.Zero) return null;
    BITMAP bm = new BITMAP(); GetObject(h, Marshal.SizeOf(bm), ref bm);
    Bitmap origen = new Bitmap(bm.bmWidth, bm.bmHeight, bm.bmWidthBytes, PixelFormat.Format32bppArgb, bm.bmBits);
    Bitmap copia = new Bitmap(origen); origen.Dispose(); DeleteObject(h); return copia;
  }
}
"@
$dir = if ($Salida) { $Salida } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
New-Item $dir -ItemType Directory -Force | Out-Null
$iconos = Join-Path $dir "iconos"
New-Item $iconos -ItemType Directory -Force | Out-Null
Get-ChildItem $iconos -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
$pares = @(@("#5b6b8c","#1d2540"),@("#e0a030","#3a2208"),@("#5fae52","#1d3a1c"),@("#2a46c9","#0a1240"),@("#c43a3a","#350b0b"),@("#8a2a3a","#1f0a12"),@("#a0845a","#2a1f12"),@("#7a4ac9","#1a0f40"),@("#2a8ac9","#0a1f3a"),@("#3a8a8a","#0f2a2a"))
$script:n = 0; $script:ic = 0; $script:lista = @()
function Js($s){ '"' + (([string]$s) -replace '\\','\\\\' -replace '"','\"') + '"' }
function Color($t){ $h = 0; foreach($c in $t.ToCharArray()){ $h = ($h*31 + [int]$c) % 1000 }; $pares[$h % $pares.Count] }
function Icono($ruta){
  try {
    if (-not $ruta -or -not (Test-Path $ruta)) { return "" }
    $script:ic++
    if ($ruta -match '\.(jpg|jpeg|png)$') { $f = "i$($script:ic)" + [IO.Path]::GetExtension($ruta); Copy-Item $ruta (Join-Path $iconos $f); return "iconos/$f" }
    $f = "i$($script:ic).png"; $b = $null
    try { $b = [IconoGrande]::Obtener($ruta, 256); if ($b) { $b.RotateFlip([System.Drawing.RotateFlipType]::RotateNoneFlipY); $b = [IconoGrande]::Recortar($b) } } catch {}
    if (-not $b) { $i = [System.Drawing.Icon]::ExtractAssociatedIcon($ruta); if ($i) { $b = $i.ToBitmap() } }
    if (-not $b) { return "" }
    $b.Save((Join-Path $iconos $f), [System.Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
    return "iconos/$f"
  } catch { return "" }
}
function Casilla($nombre,$url,$icono,$hero=""){ $c = Color $nombre; "[" + (Js $nombre) + "," + (Js $c[0]) + "," + (Js $c[1]) + "," + (Js $url) + "," + (Js $icono) + "," + (Js $hero) + "]" }
function LanzarUrl($url){ $u = "brasa://$($script:n)"; $script:lista += [pscustomobject]@{ id = "$($script:n)"; url = $url }; $script:n++; $u }
function Lanzar($ruta,$argumentos){ $u = "brasa://$($script:n)"; $script:lista += [pscustomobject]@{ id = "$($script:n)"; path = $ruta; args = $argumentos }; $script:n++; $u }
$juegos = @(); $apps = @(); $vistos = @{}

# Epic Games
$epic = "$env:ProgramData\Epic\EpicGamesLauncher\Data\Manifests"
if (Test-Path $epic) {
  Get-ChildItem $epic -Filter *.item -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      $j = Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($j.DisplayName -and $j.LaunchExecutable -and -not $vistos[$j.DisplayName.ToLower()]) {
        $vistos[$j.DisplayName.ToLower()] = 1
        $url = "com.epicgames.launcher://apps/$($j.CatalogNamespace)%3A$($j.CatalogItemId)%3A$($j.AppName)?action=launch&silent=true"
        $icono = ""
        $ok = $j.InstallLocation -and (Test-Path $j.InstallLocation)
        if ($ok -and $j.LaunchExecutable -match 'Launcher') {
          $sh2 = Get-ChildItem (Split-Path (Join-Path $j.InstallLocation $j.LaunchExecutable)) -Filter *Shipping.exe -ErrorAction SilentlyContinue | Select-Object -First 1
          if ($sh2) { $icono = Icono $sh2.FullName }
        }
        if (-not $icono) { $icono = Icono (Join-Path $j.InstallLocation $j.LaunchExecutable) }
        if (-not $icono -and $ok) {
          $exes = Get-ChildItem $j.InstallLocation -Filter *.exe -Recurse -Depth 2 -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'unins|crash|redist|setup|eac|easyanticheat|vc_|dxsetup|prereq|helper' } | Select-Object -First 4
          foreach ($e in $exes) { $icono = Icono $e.FullName; if ($icono) { break } }
        }
        $juegos += Casilla $j.DisplayName (LanzarUrl $url) $icono
      }
    } catch {}
  }
}

# Steam
$steam = (Get-ItemProperty "HKCU:\Software\Valve\Steam" -ErrorAction SilentlyContinue).SteamPath
if ($steam) {
  $bibliotecas = @($steam)
  $vdf = Join-Path $steam "steamapps\libraryfolders.vdf"
  if (Test-Path $vdf) { [regex]::Matches((Get-Content $vdf -Raw), '"path"\s+"([^"]+)"') | ForEach-Object { $bibliotecas += ($_.Groups[1].Value -replace '\\\\','\') } }
  $bibliotecas | Select-Object -Unique | ForEach-Object {
    Get-ChildItem (Join-Path $_ "steamapps") -Filter "appmanifest_*.acf" -ErrorAction SilentlyContinue | ForEach-Object {
      $t = Get-Content $_.FullName -Raw -Encoding UTF8
      $id = [regex]::Match($t,'"appid"\s+"(\d+)"').Groups[1].Value
      $nom = [regex]::Match($t,'"name"\s+"([^"]+)"').Groups[1].Value
      $dirn = [regex]::Match($t,'"installdir"\s+"([^"]+)"').Groups[1].Value
      if ($nom -match '^appid_\d+$' -and $dirn) { $nom = $dirn }
      if ($id -and $nom -and $nom -notmatch 'Steamworks|Redistributable|Proton|Steam Linux' -and -not $vistos[$nom.ToLower()]) {
        $vistos[$nom.ToLower()] = 1
        $lc = Join-Path $steam "appcache\librarycache"
        $cover = Join-Path $lc "${id}_library_600x900.jpg"
        if (-not (Test-Path $cover)) {
          $cover = ""
          $dc = Join-Path $lc $id
          if (Test-Path $dc) { $f = Get-ChildItem $dc -Recurse -Filter "library_600x900*.jpg" -ErrorAction SilentlyContinue | Select-Object -First 1; if ($f) { $cover = $f.FullName } }
        }
        $icono = Icono $cover
        if (-not $icono) {
          $ruta = ""
          foreach ($rk in @("HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Steam App $id","HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Steam App $id")) {
            $di = (Get-ItemProperty $rk -ErrorAction SilentlyContinue).DisplayIcon
            if ($di) { $ruta = ($di -replace '"','' -replace ',\d+$',''); break }
          }
          $icono = Icono $ruta
        }
        $hero = ""
        $hp = Join-Path $lc "${id}_library_hero.jpg"
        if (Test-Path $hp) { $hero = Icono $hp }
        else {
          $dc2 = Join-Path $lc $id
          if (Test-Path $dc2) { $f2 = Get-ChildItem $dc2 -Recurse -Filter "library_hero*.jpg" -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch 'blur' } | Select-Object -First 1; if ($f2) { $hero = Icono $f2.FullName } }
        }
        $juegos += Casilla $nom (LanzarUrl "steam://rungameid/$id") $icono $hero
      }
    }
  }
}

# Riot Games (VALORANT, League of Legends)
$ri = "$env:ProgramData\Riot Games\RiotClientInstalls.json"
if (Test-Path $ri) {
  try {
    $rc = (Get-Content $ri -Raw | ConvertFrom-Json).rc_default
    if ($rc -and (Test-Path $rc)) {
      $raiz = Split-Path (Split-Path $rc)
      $productos = @(@("VALORANT","valorant","valorant.live","$raiz\VALORANT\live\VALORANT.exe"), @("League of Legends","league_of_legends","league_of_legends.live","$raiz\League of Legends\LeagueClient.exe"))
      foreach ($p in $productos) {
        if ((Test-Path "$env:ProgramData\Riot Games\Metadata\$($p[2])") -and -not $vistos[$p[0].ToLower()]) {
          $vistos[$p[0].ToLower()] = 1
          $icono = Icono $p[3]; if (-not $icono) { $icono = Icono $rc }
          $juegos += Casilla $p[0] (Lanzar $rc "--launch-product=$($p[1]) --launch-patchline=live") $icono
        }
      }
    }
  } catch {}
}

# Programas del menu Inicio (los de configuracion/sistema se guardan aparte y se ocultan)
$reCarpetas = 'Administrative Tools|Herramientas administrativas|Windows Tools|Herramientas de Windows|Windows System|Sistema de Windows|System Tools|Herramientas del sistema|Maintenance|Mantenimiento|Accessibility|Accesibilidad|Ease of Access|Facilidad de acceso|PowerShell'
$reAjustes = 'Component Services|Servicios de componentes|Computer Management|Administraci.n de equipos|Disk Cleanup|Liberador de espacio|dfrgui|Defragment|Desfragmentar|Event Viewer|Visor de eventos|^Services$|^Servicios$|Task Scheduler|Programador de tareas|Registry Editor|Editor del Registro|System Configuration|Configuraci.n del sistema|System Information|Informaci.n del sistema|Resource Monitor|Monitor de recursos|Performance Monitor|Monitor de rendimiento|ODBC|iSCSI|Memory Diagnostic|Diagn.stico de memoria|Firewall|Security Policy|Directiva de seguridad|Control Panel|Panel de control|^Settings$|^Configuraci.n$|Task Manager|Administrador de tareas|Steps Recorder|Grabadora de pasos|Character Map|Mapa de caracteres|Remote Desktop|Escritorio remoto|Quick Assist|Asistencia r.pida|Command Prompt|S.mbolo del sistema|Narrator|Narrador|Magnifier|Lupa|On-Screen Keyboard|Teclado en pantalla|Print Management|Recovery Drive|Unidad de recuperaci.n|Windows Security|Seguridad de Windows|Device Manager|Administrador de dispositivos|Disk Management|Network Connections|Conexiones de red|Optional Features|Caracter.sticas opcionales|System Restore|Restaurar sistema|Troubleshoot|Soluci.n de problemas|Copia de seguridad|Windows Backup|Reconocimiento de voz|Speech Recognition|^Run$|^Ejecutar$'
$ajustes = @()
$objetivos = @{}
$extra = @()
$reExplorar = 'Roblox'
$reVisible = 'Brave|Chrome|Edge|Firefox|Opera|Vivaldi|Epic Games|Steam|Riot|Battle\.net|Blizzard|EA app|Origin|Ubisoft|GOG|Xbox|Discord|Spotify|Netflix|Disney|YouTube|Twitch|Prime Video|HBO|^Max$|Crunchyroll|Paramount|Plex|OBS|Minecraft|Rockstar|Nvidia GeForce NOW|GeForce NOW'
$reRuido = '\bAMD\b|Radeon|Adrenalin|Node\.js|Calculator|Calculadora|Notepad|Bloc de notas|Snipping|Recorte|Launch APP|Install Additional|Windows Media Player|^Paint$|WordPad|Python|\bGit\b|Java|Visual Studio|Docker|NVIDIA|Intel|Realtek|Clipchamp|OneDrive|Cortana|^Word$|^Excel$|^PowerPoint$|^Outlook|^OneNote|Teams|Skype|Terminal|Sticky|Notas rapidas|Sound Recorder|Grabadora|Voice Recorder|Camera|Camara|Photos|Fotos|Alarms|Alarmas|Mail|Calendar|Calendario|Maps|Mapas|Weather|Clima|Feedback|Get Help|Tips|Consejos'
$sh = New-Object -ComObject WScript.Shell
$carpetas = @("$env:ProgramData\Microsoft\Windows\Start Menu\Programs", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs")
foreach ($c in $carpetas) {
  Get-ChildItem $c -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object {
    $nom = $_.BaseName
    $rel = $_.DirectoryName.Substring($c.Length)
    if ($nom -notmatch 'desinstal|uninstall|readme|l.eme|ayuda|help|manual|sitio|website|documentaci' -and -not $vistos[$nom.ToLower()]) {
      $vistos[$nom.ToLower()] = 1
      $clave = ""
      try { $lk = $sh.CreateShortcut($_.FullName); $clave = ($lk.TargetPath + "|" + $lk.Arguments).ToLower() } catch {}
      if ($clave -and $clave -ne "|") { if ($objetivos[$clave]) { return }; $objetivos[$clave] = 1 }
      $esVis = ($nom -match $reVisible) -and ($nom -notmatch $reExplorar)
      if (($rel -match $reCarpetas) -or ($nom -match $reAjustes) -or ($nom -match $reRuido)) {
        $ajustes += Casilla $nom (Lanzar $_.FullName "") ""
      } elseif (($esVis -and $apps.Count -lt 40) -or $extra.Count -lt 100) {
        $icono = ""
        try {
          $l = $sh.CreateShortcut($_.FullName)
          if ($l.TargetPath) { $icono = Icono $l.TargetPath }
          if (-not $icono) { $loc = ($l.IconLocation -replace ',-?\d+$',''); if ($loc) { $icono = Icono $loc } }
        } catch {}
        if (-not $icono) { $icono = Icono $_.FullName }
        $cas = Casilla $nom (Lanzar $_.FullName "") $icono
        if ($esVis -and $apps.Count -lt 40) { $apps += $cas } else { $extra += $cas }
      }
    }
  }
}

$cfg = ""
if (-not $Salida) {
# Servidor local (para abrir juegos sin avisos del navegador)
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*servidor.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$puerto = 0
foreach ($p in 47831..47860) { try { $t = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $p); $t.Start(); $t.Stop(); $puerto = $p; break } catch {} }
$token = [guid]::NewGuid().ToString('N')
$cfg = ""
if ($puerto) {
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + (Join-Path $dir 'servidor.ps1') + '"'),$puerto,$token)
  for ($i = 0; $i -lt 24; $i++) {
    Start-Sleep -Milliseconds 250
    try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $puerto); $c.Close(); $cfg = "window.BRASA_PORT = $puerto;`nwindow.BRASA_TOKEN = `"$token`";`n"; break } catch {}
  }
}
}
$txt = $cfg + "window.DETECTADOS_JUEGOS = [`n" + ($juegos -join ",`n") + "`n];`nwindow.DETECTADOS_APPS = [`n" + ($apps -join ",`n") + "`n];`nwindow.DETECTADOS_AJUSTES = [`n" + ($ajustes -join ",`n") + "`n];`n" + "window.DETECTADOS_EXTRA = [`n" + ($extra -join ",`n") + "`n];`n"
[IO.File]::WriteAllText((Join-Path $dir "detectados.js"), $txt, (New-Object Text.UTF8Encoding($false)))
ConvertTo-Json -InputObject @($script:lista) -Compress | Set-Content (Join-Path $dir "lista.json") -Encoding UTF8

if (-not $Salida) {
# Registrar brasa:// (solo tu usuario, sin administrador)
$k = "HKCU:\Software\Classes\brasa"
New-Item $k -Force | Out-Null
Set-ItemProperty $k -Name "(default)" -Value "URL:Brasa OS"
New-ItemProperty $k -Name "URL Protocol" -Value "" -Force | Out-Null
New-Item "$k\shell\open\command" -Force | Out-Null
Set-ItemProperty "$k\shell\open\command" -Name "(default)" -Value ('powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $dir "abrir.ps1") + '" "%1"')
}
