# Starts Metro for the development build "streepje (dev)", pinned to this PC's
# real LAN address. Not for Expo Go: Expo Go does not run this app's SDK.
#
# Without the pin, Expo can advertise one of the VMware virtual adapters
# (192.168.196.1 / 192.168.149.1), which your phone cannot reach.
# This picks the address on the interface that actually has the default route.
#
# Away from this network, or if the phone will not connect, serve it over
# Tailscale instead: see "Test on both phones" in AGENTS.md.

$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Sort-Object RouteMetric | Select-Object -First 1

if ($null -eq $route) {
    Write-Host "No network connection found." -ForegroundColor Red
    exit 1
}

$ip = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex |
    Select-Object -First 1).IPAddress

Write-Host "Serving on $ip (interface: $($route.InterfaceAlias))" -ForegroundColor Green
Write-Host "Open http://${ip}:8081 in the dev build `"streepje (dev)`"." -ForegroundColor Green
Write-Host "Your phone must be on the same network. If it will not connect, serve it" -ForegroundColor DarkGray
Write-Host "over Tailscale instead: see `"Test on both phones`" in AGENTS.md." -ForegroundColor DarkGray
Write-Host ""

$env:APP_VARIANT = 'development'
$env:REACT_NATIVE_PACKAGER_HOSTNAME = $ip
npx expo start --dev-client
