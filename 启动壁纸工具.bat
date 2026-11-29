@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   爆款壁纸筛选工具 - 启动中
echo ============================================
python 壁纸工具服务.py
if errorlevel 1 (
  echo.
  echo 启动失败，请检查 Python 与 requests 是否安装。
  pause
)
