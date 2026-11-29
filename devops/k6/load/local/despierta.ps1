# Mantiene Windows despierto mientras viva este proceso (no cambia la configuración de energía).
$firma = '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
$tipo = Add-Type -PassThru -Name Energia -Namespace M5Carga -MemberDefinition $firma
[void]$tipo::SetThreadExecutionState([uint32]"0x80000003")
while ($true) { Start-Sleep -Seconds 30 }
