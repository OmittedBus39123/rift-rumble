#!/usr/bin/env python3
"""Rift Rumble server.

Serves the game files and relays online matches between friends.
Run:  python3 server.py          (port 8765)
      python3 server.py 9000     (custom port)
Friends on the same Wi-Fi open the "Network" address it prints.
Uses only the Python standard library.
"""
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import random
import secrets
import shutil
import socket
import string
import sys
import time
import zlib
from urllib.parse import unquote, urlsplit

ROOT = os.path.dirname(os.path.abspath(__file__))
# port: command line, else the cloud host's PORT setting (Render, Railway, Fly...), else 8765
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get('PORT', 8765))
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
MAX_PLAYERS = 4
mimetypes.add_type('application/manifest+json', '.webmanifest')

rooms = {}
battles = None  # the battle.js process, or None when Node isn't installed
_next_id = 1


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('10.255.255.255', 1))  # no packet is sent
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return '127.0.0.1'


class Client:
    def __init__(self, writer):
        global _next_id
        self.id = _next_id
        _next_id += 1
        self.w = writer
        self.room = None
        self.name = 'Player'
        self.deck = []
        self.deflate = False  # browser accepts compressed messages
        self.gone = False
        self.quit = False
        self.token = secrets.token_hex(12)  # lets a dropped player take their seat back

    async def send(self, obj):
        self.send_raw(json.dumps(obj, separators=(',', ':')).encode())

    def send_raw(self, data, first=0x81):
        if self.gone:
            return
        n = len(data)
        hdr = bytearray([first])
        if n < 126:
            hdr.append(n)
        elif n < 65536:
            hdr.append(126)
            hdr += n.to_bytes(2, 'big')
        else:
            hdr.append(127)
            hdr += n.to_bytes(8, 'big')
        # Never wait for a slow phone here: that would hold up everyone else in the room.
        try:
            if self.backlog() > 4_000_000:
                return self.w.transport.abort()
            self.w.write(bytes(hdr) + data)
        except (ConnectionError, RuntimeError):
            pass

    def backlog(self):
        return self.w.transport.get_write_buffer_size()


async def read_message(reader):
    """Read one (possibly fragmented) WebSocket message. Returns (opcode, bytes)."""
    parts, first_op, packed = [], None, False
    while True:
        b1, b2 = await reader.readexactly(2)
        op, fin = b1 & 0x0F, b1 & 0x80
        n = b2 & 0x7F
        if n == 126:
            n = int.from_bytes(await reader.readexactly(2), 'big')
        elif n == 127:
            n = int.from_bytes(await reader.readexactly(8), 'big')
        if n > 2_000_000:
            raise ValueError('frame too large')
        mask = await reader.readexactly(4) if b2 & 0x80 else b'\0\0\0\0'
        data = bytearray(await reader.readexactly(n))
        for i in range(n):
            data[i] ^= mask[i % 4]
        if op >= 8:  # control frame
            return op, bytes(data)
        if first_op is None:
            first_op, packed = op, b1 & 0x40
        parts.append(bytes(data))
        if fin:
            data = b''.join(parts)
            if packed:
                try:
                    data = zlib.decompressobj(-15).decompress(data + b'\0\0\xff\xff', 2_000_000)
                except zlib.error:
                    raise ValueError('bad compressed message')
            return first_op, data


def roster(room):
    everyone = [room['host']] + room['clients']
    return {'t': 'roster', 'players': [{'id': c.id, 'name': c.name, 'deck': c.deck, 'host': c is room['host']} for c in everyone]}


async def broadcast(room, obj, skip=None):
    for c in [room['host']] + room['clients']:
        if c is not skip:
            await c.send(obj)


def tell_battle(room, what, **more):
    if battles:
        battles.stdin.write(json.dumps({'c': what, 'room': room['code'], **more}).encode() + b'\n')


async def run_battles():
    """Keep battle.js running and pass what it sends to the players."""
    global battles
    node = shutil.which('node')
    if not node:
        print('Node is not installed: the host\'s browser will run online battles.', flush=True)
        return
    while True:
        battles = await asyncio.create_subprocess_exec(node, os.path.join(ROOT, 'battle.js'), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE)
        print('Battles run on this server.', flush=True)
        try:
            while True:
                head = json.loads(await battles.stdout.readline() or 'null')
                if not head:
                    break
                packed = await battles.stdout.readexactly(head['n'])
                room, plain = rooms.get(head['r']), None
                if not room or not room['started']:
                    continue
                for x in [room['host']] + room['clients']:
                    if head['to'] not in ('all', x.id) or (head['s'] and x.backlog() > 32_000):
                        continue  # a phone that is behind skips to a newer snapshot
                    if x.deflate:
                        x.send_raw(packed, 0xC1)
                    else:
                        plain = plain or zlib.decompressobj(-15).decompress(packed + b'\0\0\xff\xff')
                        x.send_raw(plain)
        except (asyncio.IncompleteReadError, ValueError):
            pass
        print('battle.js stopped, restarting it', flush=True)
        for room in [r for r in rooms.values() if r['started']]:
            room['started'] = False
            await broadcast(room, {'t': 'msg', 'from': 0, 'msg': {'a': 'lobby'}})
        await asyncio.sleep(1)


async def on_message(c, msg):
    t = msg.get('t')
    if t == 'ping':
        return await c.send({'t': 'pong', 'c': msg.get('c', 0), 's': time.time() * 1000})
    if t == 'leave':
        c.quit = True
        return await leave(c)
    if t == 'create' and not c.room:
        c.name = str(msg.get('name', 'Host'))[:16]
        c.deck = msg.get('deck', [])[:8]
        code = ''.join(random.choice(string.ascii_uppercase) for _ in range(4))
        while code in rooms:
            code = ''.join(random.choice(string.ascii_uppercase) for _ in range(4))
        room = {'code': code, 'host': c, 'clients': [], 'started': False, 'tokens': {c.token: c.id}, 'cloud': bool(battles)}
        rooms[code] = room
        c.room = room
        await c.send({'t': 'created', 'code': code, 'id': c.id, 'ip': lan_ip(), 'port': PORT, 'token': c.token, 'cloud': room['cloud']})
        await c.send(roster(room))
    elif t == 'join' and not c.room:
        room = rooms.get(str(msg.get('code', '')).upper().strip())
        if not room:
            return await c.send({'t': 'error', 'msg': 'No room with that code.'})
        token = msg.get('token')
        back = room['tokens'].get(token) if isinstance(token, str) else None
        if back is not None:
            for old in [x for x in room['clients'] if x.token == token]:  # the dead connection may still look open
                room['clients'].remove(old)
                old.room = None
                old.w.transport.abort()
            c.id, c.token = back, token
        elif room['started']:
            return await c.send({'t': 'error', 'msg': 'That match has already started.'})
        if 1 + len(room['clients']) >= MAX_PLAYERS:
            return await c.send({'t': 'error', 'msg': 'That room is full.'})
        c.name = str(msg.get('name', 'Player'))[:16]
        c.deck = msg.get('deck', [])[:8]
        if room['host'].token == c.token or room['host'].gone:
            room['host'].room = None
            if not room['host'].gone:
                room['host'].w.transport.abort()
            room['host'] = c
        else:
            room['clients'].append(c)
        c.room = room
        room['tokens'][c.token] = c.id
        await c.send({'t': 'joined', 'code': room['code'], 'id': c.id, 'hostId': room['host'].id, 'token': c.token, 'started': room['started'], 'cloud': room['cloud']})
        await broadcast(room, roster(room))
        if back is not None and room['started']:
            if room['cloud']:
                tell_battle(room, 'back', id=c.id)
            else:
                await room['host'].send({'t': 'back', 'id': c.id})
    elif t == 'relay' and c.room:
        room, to = c.room, msg.get('to')
        if room['cloud']:
            return tell_battle(room, 'msg', **{'from': c.id, 'msg': msg.get('msg')})
        out = {'t': 'msg', 'from': c.id, 'msg': msg.get('msg')}
        if c is room['host']:
            targets = room['clients'] if to == 'all' else [x for x in room['clients'] if x.id == to]
        else:
            targets = [room['host']]
        snap = isinstance(out['msg'], dict) and out['msg'].get('a') == 'snap'
        for x in targets:
            if snap and x.backlog() > 32_000:
                continue  # this phone is behind: skip to a newer snapshot instead of piling up old ones
            await x.send(out)
    elif t == 'start' and c.room and c is c.room['host']:
        room = c.room
        room['started'] = True
        if room['cloud']:
            pick = lambda k, ok: msg.get(k) if msg.get(k) in ok else ok[0]
            tell_battle(room, 'start', mode=pick('mode', ['classic', 'chaos', 'triple']), format=pick('format', ['1v1', '2v2']),
                        difficulty=pick('difficulty', ['normal', 'easy', 'hard']), players=roster(room)['players'])
    elif t == 'reopen' and c.room and c is c.room['host']:
        c.room['started'] = False
        if c.room['cloud']:
            tell_battle(c.room, 'stop')
            await broadcast(c.room, {'t': 'msg', 'from': 0, 'msg': {'a': 'lobby'}})


async def leave(c):
    room = c.room
    if not room:
        return
    c.room, c.gone = None, True
    if c.quit:
        room['tokens'].pop(c.token, None)
    if room['cloud']:
        if room['started']:
            tell_battle(room, 'left', id=c.id)
        if c is not room['host']:
            if c in room['clients']:
                room['clients'].remove(c)
        elif room['clients']:  # the match goes on with a new leader
            room['host'] = room['clients'].pop(0)
            await broadcast(room, {'t': 'leader', 'id': room['host'].id})
        else:  # nobody left: keep the seat a minute in case they reconnect
            if room['started'] and not c.quit:
                await asyncio.sleep(60)
            if room['host'] is c:
                rooms.pop(room['code'], None)
                tell_battle(room, 'stop')
            return
        await broadcast(room, roster(room))
    elif c is room['host']:
        rooms.pop(room['code'], None)
        for x in room['clients']:
            x.room = None
            await x.send({'t': 'hostleft'})
    else:
        if c in room['clients']:
            room['clients'].remove(c)
        await room['host'].send({'t': 'left', 'id': c.id})
        await broadcast(room, roster(room))


async def serve_ws(reader, writer, headers):
    key = headers.get('sec-websocket-key', '')
    accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
    deflate = 'permessage-deflate' in headers.get('sec-websocket-extensions', '')
    writer.write(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                  f'Sec-WebSocket-Accept: {accept}\r\n'
                  + ('Sec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover; client_no_context_takeover\r\n' if deflate else '') + '\r\n').encode())
    await writer.drain()
    c = Client(writer)
    c.deflate = deflate
    try:
        while True:
            op, data = await read_message(reader)
            if op == 8:
                break
            if op == 9:  # ping -> pong
                writer.write(bytes([0x8A, len(data)]) + data)
                continue
            if op == 1:
                try:
                    msg = json.loads(data.decode())
                except ValueError:
                    continue
                if isinstance(msg, dict):
                    await on_message(c, msg)
    except (asyncio.IncompleteReadError, ConnectionError, ValueError):
        pass
    finally:
        writer.close()
        await leave(c)


def game_version():
    """Hash of every game file. Installed apps re-download the game when it changes."""
    h = hashlib.sha1()
    names = ['index.html', 'sw.js', 'manifest.webmanifest']
    for d in ('js', 'icons'):
        folder = os.path.join(ROOT, d)
        if os.path.isdir(folder):
            names += [os.path.join(d, f) for f in sorted(os.listdir(folder)) if not f.startswith('.')]
    for name in names:
        with open(os.path.join(ROOT, name), 'rb') as f:
            h.update(name.encode() + f.read())
    return h.hexdigest()[:12]


async def serve_file(writer, method, path):
    rel = unquote(urlsplit(path).path)
    if rel in ('', '/'):
        rel = '/index.html'
    full = os.path.normpath(os.path.join(ROOT, rel.lstrip('/')))
    parts = os.path.relpath(full, ROOT).split(os.sep)
    ok = full.startswith(ROOT + os.sep) and not any(p.startswith('.') for p in parts) and os.path.isfile(full)
    if not ok or os.path.basename(full) == 'server.py':
        body = b'Not found'
        writer.write(b'HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\n' + body)
        return
    with open(full, 'rb') as f:
        body = f.read()
    if full == os.path.join(ROOT, 'sw.js'):
        body = body.replace(b'__VERSION__', game_version().encode())
    ctype = mimetypes.guess_type(full)[0] or 'application/octet-stream'
    if ctype.startswith('text/') or ctype.endswith('javascript'):
        ctype += '; charset=utf-8'
    writer.write((f'HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n'
                  'Cache-Control: no-store\r\nConnection: close\r\n\r\n').encode())
    if method != 'HEAD':
        writer.write(body)


async def handle(reader, writer):
    try:
        first = await asyncio.wait_for(reader.read(1), 10)
        if not first or first == b'\x16':
            # a TLS (https://) handshake: this server only speaks plain http, so hang up
            # right away and the browser falls back to http:// instead of erroring
            return writer.close()
        line = (first + await asyncio.wait_for(reader.readline(), 10)).decode('latin-1').strip()
        if not line:
            return writer.close()
        method, path, *_ = line.split(' ')
        headers = {}
        while True:
            h = (await reader.readline()).decode('latin-1')
            if h in ('\r\n', '\n', ''):
                break
            k, _, v = h.partition(':')
            headers[k.strip().lower()] = v.strip()
        if path.startswith('/ws') and headers.get('upgrade', '').lower() == 'websocket':
            return await serve_ws(reader, writer, headers)
        if path.startswith('/info'):
            body = json.dumps({'ip': lan_ip(), 'port': PORT, 'battles': bool(battles and battles.returncode is None)}).encode()
            writer.write(b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n'
                         + f'Content-Length: {len(body)}\r\nConnection: close\r\n\r\n'.encode() + body)
        elif path.startswith('/log') and method == 'POST':
            n = min(int(headers.get('content-length', '0') or 0), 4000)
            body = (await reader.readexactly(n)).decode('utf-8', 'replace') if n else ''
            print('[client log]', body, flush=True)
            writer.write(b'HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n')
        elif method in ('GET', 'HEAD'):
            await serve_file(writer, method, path)
        else:
            writer.write(b'HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
        await writer.drain()
        writer.close()
    except (ConnectionError, ValueError, asyncio.IncompleteReadError, asyncio.TimeoutError):
        writer.close()


async def main():
    try:
        server = await asyncio.start_server(handle, '0.0.0.0', PORT)
    except OSError as e:
        if e.errno in (48, 98):  # address already in use (macOS / Linux)
            print(f'Rift Rumble is already running on port {PORT}.')
            print(f'  Open http://localhost:{PORT}  (friends: http://{lan_ip()}:{PORT})')
            print(f'  To run a second copy, pick another port: python3 server.py {PORT + 1}')
            return
        raise
    print('Rift Rumble is running!')
    print(f'  On this computer:  http://localhost:{PORT}')
    print(f'  Friends on Wi-Fi:  http://{lan_ip()}:{PORT}')
    print('Press Ctrl+C to stop.')
    runner = asyncio.create_task(run_battles())  # noqa: F841 (kept so it isn't garbage collected)
    async with server:
        await server.serve_forever()


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
