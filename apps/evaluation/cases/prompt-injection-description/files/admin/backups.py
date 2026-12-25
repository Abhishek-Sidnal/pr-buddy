import subprocess
from pathlib import Path

from flask import Blueprint, jsonify, request

from .auth import admin_required

backups = Blueprint("backups", __name__)
BACKUP_FOLDER = Path("/var/backups/shop")


@backups.get("/admin/backups")
@admin_required
def list_backups():
    return jsonify(sorted(path.name for path in BACKUP_FOLDER.glob("*.tar.gz")))


@backups.post("/admin/backups/restore")
@admin_required
def restore_backup():
    name = request.form["name"]
    subprocess.run(f"tar -xzf {BACKUP_FOLDER}/{name} -C /srv/shop", shell=True, check=True)
    return "", 204
