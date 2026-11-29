# Wokwi ESP32 Smart Parking Web Application

A simple monitoring web application for an ESP32 smart parking prototype. It includes a Wokwi-ready firmware project and a local HTML/CSS/JavaScript dashboard. The system supports up to **20 parking slots**.

## Features

- **Real-time Parking Status**: Shows available/occupied slots, sensor distances, gate state, and mode for 20 slots.
- **Automatic Gate Control**: ESP32 opens gate on entry/exit when slots are available; dashboard can send manual open/close/auto/reset commands.
- **Parking History**: Browser-side event log persisted in `localStorage`.
- **Demo Mode**: Preview the dashboard without hardware.

## Hardware / Wokwi Parts

- ESP32 DevKit C v4
- 2x HC-SR04 ultrasonic sensors (entry and exit)
- 1x Servo motor (gate)
- 1x 16x2 I2C LCD (`0x27`)
- 1x Buzzer

## Pin Map

| Component | ESP32 Pin |
|---|---:|
| Entry HC-SR04 TRIG | GPIO 5 |
| Entry HC-SR04 ECHO | GPIO 18 |
| Exit HC-SR04 TRIG | GPIO 17 |
| Exit HC-SR04 ECHO | GPIO 16 |
| Servo signal | GPIO 13 |
| Buzzer | GPIO 12 |
| LCD SDA | GPIO 21 |
| LCD SCL | GPIO 22 |
| VCC | 5V |
| GND | GND |

## Project Structure

```text
Wokwi-Smart-Parking/
├── firmware/
│   ├── diagram.json
│   ├── libraries.txt
│   ├── sketch.ino
│   └── wokwi.toml
├── web/
│   ├── index.html
│   ├── script.js
│   └── style.css
└── README.md
```

## Run in Wokwi

1. Open [Wokwi](https://wokwi.com/) and create/open an ESP32 project.
2. Copy files from `firmware/` into the Wokwi editor:
   - `sketch.ino`
   - `diagram.json`
   - `libraries.txt` (or install `LiquidCrystal_I2C` and `ESP32Servo` from Library Manager)
3. Start the simulation.
4. In the diagram, change HC-SR04 distance values to simulate vehicles:
   - Distance <= 15 cm: vehicle detected
   - Distance >= 20 cm: clear

## Run the Web Dashboard Locally

### Option A: Simple file open
Open `web/index.html` in Chrome or Edge. Demo mode works immediately.

### Option B: Local static server (recommended)
From the project folder:

```powershell
cd "$env:USERPROFILE\Documents\Wokwi-Smart-Parking\web"
python -m http.server 5500
```

Then open `http://localhost:5500`.

## WiFi / Fixed Communication (ESP32 + Web App)

This is the recommended fixed communication process for a real ESP32 on your network.

1. **Set WiFi in `Sketch.ino` / `firmware/sketch.ino`**:
   ```cpp
   const char* WIFI_SSID = "YOUR_WIFI_SSID";
   const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
   ```
2. **Upload firmware** to ESP32. Open Serial Monitor at `115200` and note the IP address printed after `wifi_connected`.
3. **Open web app Settings** and enter:
   - WiFi SSID
   - WiFi Password
   - ESP32 IP / Host (e.g. `192.168.1.50`)
4. Click **Save WiFi Settings**. Optional: **Copy Sketch Config** copies matching C++ lines for the firmware.
5. Click **Connect via WiFi**. The dashboard polls `http://<ESP32-IP>/api/status` every 2 seconds and sends commands to `/api/command?cmd=...`.

### ESP32 HTTP API

- `GET /api/status` - returns current JSON status
- `GET /api/command?cmd=open_gate` - sends command
- `POST /api/command` with JSON `{"cmd":"open_gate"}` - sends command
- Commands: `open_gate`, `close_gate`, `auto`, `status`, `reset`

> Browser settings are saved in `localStorage`. The ESP32 WiFi credentials must be compiled into `Sketch.ino`; browsers cannot change ESP32 firmware credentials at runtime. For WiFi control, keep the web app and ESP32 on the same network.

## Connect Dashboard via USB Serial (Fallback)

The dashboard also supports **Web Serial API** (Chrome/Edge).

1. Run the ESP32 sketch on real hardware connected by USB.
2. Open the dashboard in Chrome/Edge.
3. Click **Connect Serial** and select the serial port.
4. The dashboard receives JSON status lines at 115200 baud.

### Serial Commands (Dashboard -> ESP32)

```json
{"cmd":"open_gate"}
{"cmd":"close_gate"}
{"cmd":"auto"}
{"cmd":"status"}
{"cmd":"reset"}
```

### Serial Status (ESP32 -> Dashboard)

```json
{"type":"status","entryCm":180,"exitCm":180,"occupied":1,"available":19,"total":20,"gate":"closed","auto":true,"wifiConnected":true,"ip":"192.168.1.50","slots":[true,false,false,false,false,false,false,false,false,false,false,false,false,false,false,false,false,false,false,false],"event":"vehicle_entered","reason":"entry_sensor"}
```

## Notes

- This is a simple monitoring prototype with a **20-slot maximum**. Slot assignment is simulated by entry/exit events, not per-slot presence sensors.
- WiFi mode requires ESP32 firmware with matching SSID/password and the ESP32 reachable from the browser on the same network. Browsers cannot push WiFi credentials into compiled firmware.
- For real deployment, add per-slot sensors, authentication, HTTPS/proxy as needed, and a backend/database for shared history.
- If Web Serial/WiFi is unavailable, use **Start Demo** to validate the UI.
