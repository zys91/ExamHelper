#!/bin/bash

### BEGIN INIT INFO
# Provides:          service_manager
# Required-Start:    $remote_fs $syslog
# Required-Stop:     $remote_fs $syslog
# Default-Start:     2 3 4 5
# Default-Stop:      0 1 6
# Short-Description: Manage custom service
# Description:       Start/stop custom service
### END INIT INFO

# 可配置变量
SERVICE_NAME="Server:app"  # 要管理的服务名称
SERVICE_PATH="/home/user/code/Server"       # TODO: 服务所在目录（根据你的实际路径修改）
VENV_PATH="/home/user/myenv"                # TODO: 虚拟环境路径（根据你的实际路径修改）
LOG_FILE="$SERVICE_PATH/Server.log"         # 日志文件完整路径
GRACEFUL_TIMEOUT=10                         # 优雅停止等待时间(秒)

# Gunicorn配置（使用虚拟环境中的命令）
GUNICORN_CMD="$VENV_PATH/bin/gunicorn"
GUNICORN_ARGS="-w 4 -k uvicorn.workers.UvicornWorker Server:app --bind 0.0.0.0:8080 --log-level info --access-logfile - --error-logfile - --capture-output"

# 检查虚拟环境是否存在
check_venv() {
    if [ ! -f "$GUNICORN_CMD" ]; then
        echo "Error: Virtual environment not found at $VENV_PATH"
        echo "Please create virtual environment first: python3 -m venv myenv"
        exit 1
    fi
}

# 激活虚拟环境并运行命令
run_in_venv() {
    cd "$SERVICE_PATH" || { echo "Failed to cd to $SERVICE_PATH"; exit 1; }
    source "$VENV_PATH/bin/activate"
    $@
    deactivate
}

# 获取服务PID
get_service_pid() {
    pgrep -f "$GUNICORN_CMD.*$SERVICE_NAME"
}

# 检查服务是否在运行
is_service_running() {
    [ -n "$(get_service_pid)" ]
}

# 优雅停止服务
stop_service() {
    echo "Stopping $SERVICE_NAME gracefully..."
    local pid=$(get_service_pid)
    
    if [ -z "$pid" ]; then
        echo "$SERVICE_NAME is not running"
        return 0
    fi

    # 发送SIGTERM信号
    kill -15 $pid 2>/dev/null
    
    # 等待进程退出
    local count=0
    while [ $count -lt $GRACEFUL_TIMEOUT ]; do
        if ! ps -p $pid > /dev/null 2>&1; then
            break
        fi
        sleep 1
        ((count++))
    done

    # 如果进程仍然存在，强制终止
    if ps -p $pid > /dev/null 2>&1; then
        echo "Service did not stop gracefully after $GRACEFUL_TIMEOUT seconds, forcing kill..."
        kill -9 $pid
        sleep 1
    fi

    echo "Stopped $SERVICE_NAME"
}

# 启动服务
start_service() {
    if is_service_running; then
        echo "$SERVICE_NAME is already running with PID $(get_service_pid)"
        return 1
    fi

    check_venv
    
    echo "Starting $SERVICE_NAME..."
    cd "$SERVICE_PATH" || { echo "Failed to cd to $SERVICE_PATH"; exit 1; }
    
    # 使用虚拟环境启动服务
    nohup $GUNICORN_CMD $GUNICORN_ARGS > "$LOG_FILE" 2>&1 &
    
    echo "$SERVICE_NAME started with PID $!"
    echo "Log file: $LOG_FILE"
}

# 重启服务
restart_service() {
    stop_service
    sleep 2
    start_service
}

# 显示服务状态详情
show_detailed_status() {
    if is_service_running; then
        local pid=$(get_service_pid)
        echo "=== $SERVICE_NAME Status ==="
        echo "Status: RUNNING"
        echo "PID: $pid"
        echo "Command: $(ps -p $pid -o cmd= 2>/dev/null || echo "Process not found")"
        echo "Uptime: $(ps -p $pid -o etime= 2>/dev/null || echo "Unknown")"
        echo "Memory: $(ps -p $pid -o rss= 2>/dev/null || echo "Unknown") KB"
        echo "Log file: $LOG_FILE"
        
        # 显示最近日志
        if [ -f "$LOG_FILE" ]; then
            echo "=== Recent Logs (last 5 lines) ==="
            tail -5 "$LOG_FILE"
        fi
    else
        echo "=== $SERVICE_NAME Status ==="
        echo "Status: STOPPED"
        echo "Log file: $LOG_FILE"
    fi
}

# 检查虚拟环境依赖
check_dependencies() {
    check_venv
    echo "Checking dependencies in virtual environment..."
    run_in_venv pip list --format=columns | grep -E "(gunicorn|uvicorn|fastapi|flask)"
}

# 主逻辑
case "${1:-restart}" in  # 默认使用restart
    start)
        start_service
        ;;
    stop)
        stop_service
        ;;
    restart)
        restart_service
        ;;
    status)
        if is_service_running; then
            echo "$SERVICE_NAME is running with PID $(get_service_pid)"
        else
            echo "$SERVICE_NAME is not running"
        fi
        ;;
    status-detail)
        show_detailed_status
        ;;
    check-env)
        check_dependencies
        ;;
    *)
        echo "Usage: $0 {start|stop|restart|status|status-detail|check-env}"
        echo ""
        echo "Commands:"
        echo "  start         - Start the service"
        echo "  stop          - Stop the service gracefully"
        echo "  restart       - Restart the service (default)"
        echo "  status        - Show basic status"
        echo "  status-detail - Show detailed status with logs"
        echo "  check-env     - Check virtual environment and dependencies"
        exit 1
        ;;
esac

exit 0
