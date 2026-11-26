# Toma una foto de las ventanas abiertas, avisa LISTO y espera hasta 2 minutos a que aparezca una nueva.
# Sale con 0 si aparecio una ventana nueva, con 1 si no.
$ign = 'powershell|pwsh|conhost|cmd|WindowsTerminal|explorer|dwm|SearchHost|SearchApp|StartMenuExperienceHost|ShellExperienceHost|TextInputHost|LockApp|Brasa'
function Ventanas { Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -notmatch $ign } | ForEach-Object { "$($_.Id):$($_.MainWindowHandle)" } }
$antes = @(Ventanas)
Write-Output "LISTO"
for ($i = 0; $i -lt 240; $i++) {
  Start-Sleep -Milliseconds 500
  $nuevas = @(Ventanas | Where-Object { $antes -notcontains $_ })
  if ($nuevas.Count -gt 0) { Start-Sleep -Seconds 1; exit 0 }
}
exit 1
