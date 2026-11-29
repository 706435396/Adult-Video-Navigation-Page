@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动导航页后台服务...
python 导航后台服务.py
pause
