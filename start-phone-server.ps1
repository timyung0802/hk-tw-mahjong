# 雀神港式台牌 — 本機及手機 Wi-Fi 聯機伺服器啟動腳本 (零安裝內置房間伺服器!)
# 支援：單機試玩 + 同一 Wi-Fi / 本機多視窗「真人在線聯機開房對戰」！

param(
    [int]$Port = 8088
)

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add("http://localhost:$Port/")

$LanEnabled = $false
try {
    $LanListener = New-Object System.Net.HttpListener
    $LanListener.Prefixes.Add("http://+:$Port/")
    $LanListener.Start()
    $Listener = $LanListener
    $LanEnabled = $true
} catch {
    $Listener.Start()
}

$LocalIP = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
    $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown'
} | Select-Object -First 1 -ExpandProperty IPAddress)

Write-Host ""
Write-Host "====================================================" -ForegroundColor Yellow
Write-Host "  🀄 雀神港式台牌（含真人在線聯機房）已啟動！" -ForegroundColor Green
Write-Host "  電腦遊玩：http://localhost:$Port/" -ForegroundColor Cyan
if ($LanEnabled -and $LocalIP) {
    Write-Host "  手機聯機：http://${LocalIP}:$Port/ (同一 Wi-Fi)" -ForegroundColor Cyan
} else {
    Write-Host "  (如需手機透過區域網絡連線，請以系統管理員權限執行本腳本)" -ForegroundColor DarkGray
}
Write-Host "  按 Ctrl+C 停止伺服器" -ForegroundColor Gray
Write-Host "====================================================" -ForegroundColor Yellow
Write-Host ""

$MimeTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.json' = 'application/manifest+json; charset=utf-8'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
    '.ico'  = 'image/x-icon'
}

# In-memory Rooms for zero-install LAN/local real-time multiplayer
$Rooms = @{}
$Rng = New-Object System.Random

function Write-JsonResponse($Response, $Obj, [int]$StatusCode = 200) {
    $Response.StatusCode = $StatusCode
    $Response.ContentType = 'application/json; charset=utf-8'
    $Json = $Obj | ConvertTo-Json -Depth 12 -Compress
    $Bytes = [System.Text.Encoding]::UTF8.GetBytes($Json)
    $Response.ContentLength64 = $Bytes.Length
    $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
}

function Read-JsonBody($Request) {
    $Reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
    $Raw = $Reader.ReadToEnd()
    $Reader.Close()
    if ([string]::IsNullOrWhiteSpace($Raw)) { return @{} }
    return ($Raw | ConvertFrom-Json)
}

function Serialize-Room($Room) {
    return @{
        code         = $Room.code
        status       = $Room.status
        hostClientId = $Room.hostClientId
        seats        = @($Room.seats)
    }
}

try {
    while ($Listener.IsListening) {
        $Context = $Listener.GetContext()
        $Req = $Context.Request
        $Res = $Context.Response

        $Res.Headers.Add('Access-Control-Allow-Origin', '*')
        $Res.Headers.Add('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        $Res.Headers.Add('Access-Control-Allow-Headers', 'Content-Type')

        if ($Req.HttpMethod -eq 'OPTIONS') {
            $Res.StatusCode = 204
            $Res.OutputStream.Close()
            continue
        }

        $Path = $Req.Url.AbsolutePath

        try {
            if ($Path -eq '/api/health') {
                Write-JsonResponse $Res @{ ok = $true; transport = 'http_relay'; activeRooms = $Rooms.Count }
            }
            elseif ($Path -eq '/api/room/create' -and $Req.HttpMethod -eq 'POST') {
                $Body = Read-JsonBody $Req
                $Code = $Rng.Next(100000, 999999).ToString()
                while ($Rooms.ContainsKey($Code)) { $Code = $Rng.Next(100000, 999999).ToString() }

                $ClientId = [string]$Body.clientId
                $Name = if ($Body.name) { [string]$Body.name } else { '房主' }
                $Avatar = if ($Body.avatar) { [string]$Body.avatar } else { '🀄' }

                $Room = @{
                    code         = $Code
                    status       = 'waiting'
                    hostClientId = $ClientId
                    seats        = @(
                        @{ clientId = $ClientId; name = $Name; avatar = $Avatar; connected = $true },
                        $null, $null, $null
                    )
                    seq          = 0
                    events       = New-Object System.Collections.ArrayList
                }
                $Rooms[$Code] = $Room
                Write-JsonResponse $Res @{ seat = 0; seq = 0; room = (Serialize-Room $Room) }
            }
            elseif ($Path -eq '/api/room/join' -and $Req.HttpMethod -eq 'POST') {
                $Body = Read-JsonBody $Req
                $Code = ([string]$Body.roomCode).Trim().ToUpper()
                if (-not $Rooms.ContainsKey($Code)) {
                    Write-JsonResponse $Res @{ error = "搵唔到房號 $Code，請確認房號是否正確" } 404
                } else {
                    $Room = $Rooms[$Code]
                    $ClientId = [string]$Body.clientId
                    $Name = if ($Body.name) { [string]$Body.name } else { '雀友' }
                    $Avatar = if ($Body.avatar) { [string]$Body.avatar } else { '😎' }

                    $SeatIdx = -1
                    for ($i = 0; $i -lt 4; $i++) {
                        if ($Room.seats[$i] -ne $null -and $Room.seats[$i].clientId -eq $ClientId) {
                            $SeatIdx = $i
                            break
                        }
                    }
                    if ($SeatIdx -eq -1) {
                        for ($i = 0; $i -lt 4; $i++) {
                            if ($Room.seats[$i] -eq $null) {
                                $SeatIdx = $i
                                $Room.seats[$i] = @{ clientId = $ClientId; name = $Name; avatar = $Avatar; connected = $true }
                                break
                            }
                        }
                    }

                    if ($SeatIdx -eq -1) {
                        Write-JsonResponse $Res @{ error = '房間已滿 4 人！' } 400
                    } else {
                        # Notify all players of room update
                        $Room.seq++
                        [void]$Room.events.Add(@{
                            seq     = $Room.seq
                            from    = 'server'
                            target  = 'all'
                            payload = @{ type = 'room_update'; room = (Serialize-Room $Room) }
                        })
                        Write-JsonResponse $Res @{ seat = $SeatIdx; seq = $Room.seq; room = (Serialize-Room $Room) }
                    }
                }
            }
            elseif ($Path -eq '/api/room/send' -and $Req.HttpMethod -eq 'POST') {
                $Body = Read-JsonBody $Req
                $Code = ([string]$Body.roomCode).Trim().ToUpper()
                if (-not $Rooms.ContainsKey($Code)) {
                    Write-JsonResponse $Res @{ error = '房間不存在' } 404
                } else {
                    $Room = $Rooms[$Code]
                    $Room.seq++
                    $Target = if ($Body.target) { [string]$Body.target } else { 'all' }
                    [void]$Room.events.Add(@{
                        seq     = $Room.seq
                        from    = [string]$Body.clientId
                        target  = $Target
                        payload = $Body.payload
                    })
                    # Keep last 200 events in ring buffer
                    if ($Room.events.Count -gt 200) {
                        $Room.events.RemoveRange(0, $Room.events.Count - 200)
                    }
                    Write-JsonResponse $Res @{ ok = $true; seq = $Room.seq }
                }
            }
            elseif ($Path -eq '/api/room/poll' -and $Req.HttpMethod -eq 'GET') {
                $Code = ([string]$Req.QueryString['room']).Trim().ToUpper()
                $ClientId = [string]$Req.QueryString['client']
                $Since = 0
                [int]::TryParse([string]$Req.QueryString['since'], [ref]$Since) | Out-Null

                if (-not $Rooms.ContainsKey($Code)) {
                    Write-JsonResponse $Res @{ error = '房間不存在' } 404
                } else {
                    $Room = $Rooms[$Code]
                    $Matched = New-Object System.Collections.ArrayList
                    foreach ($Ev in $Room.events) {
                        if ($Ev.seq -le $Since) { continue }
                        if ($Ev.target -eq 'all' -or $Ev.target -eq $ClientId -or ($Ev.target -eq 'others' -and $Ev.from -ne $ClientId)) {
                            [void]$Matched.Add(@{ seq = $Ev.seq; payload = $Ev.payload })
                        }
                    }
                    Write-JsonResponse $Res @{
                        room   = (Serialize-Room $Room)
                        events = @($Matched)
                    }
                }
            }
            else {
                # Static file server
                $RelPath = $Path.TrimStart('/')
                if ([string]::IsNullOrWhiteSpace($RelPath)) { $RelPath = 'index.html' }
                $FullPath = Join-Path $Root ($RelPath -replace '/', '\')

                if ((Test-Path $FullPath -PathType Leaf) -and ($FullPath.StartsWith($Root))) {
                    $Ext = [System.IO.Path]::GetExtension($FullPath).ToLower()
                    $Res.ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { 'application/octet-stream' }
                    $Bytes = [System.IO.File]::ReadAllBytes($FullPath)
                    $Res.ContentLength64 = $Bytes.Length
                    $Res.OutputStream.Write($Bytes, 0, $Bytes.Length)
                } else {
                    $Res.StatusCode = 404
                    $Msg = [System.Text.Encoding]::UTF8.GetBytes('404 Not Found')
                    $Res.OutputStream.Write($Msg, 0, $Msg.Length)
                }
            }
        } catch {
            Write-JsonResponse $Res @{ error = $_.Exception.Message } 500
        } finally {
            $Res.OutputStream.Close()
        }
    }
} finally {
    $Listener.Stop()
}
