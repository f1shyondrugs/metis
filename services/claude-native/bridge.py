"""One SDK process. The control socket is a lease, not an output stream."""
import array
import os
import signal
import socket
import struct
import sys

LIMIT = 1024 * 1024


def main():
    if len(sys.argv) != 2 or not os.path.isabs(sys.argv[1]):
        return 125
    signal.alarm(10)
    with os.fdopen(3, 'rb') as metadata:
        data = metadata.read(LIMIT + 1)
    if not 0 < len(data) <= LIMIT:
        return 125
    with socket.socket(socket.AF_UNIX) as control:
        control.connect(sys.argv[1])
        header = struct.pack('!I', len(data))
        count = control.sendmsg([header], [(socket.SOL_SOCKET, socket.SCM_RIGHTS,
                                            array.array('i', [0, 1, 2]))])
        control.sendall(header[count:] + data)
        signal.alarm(0)
        result = control.recv(1)
        return result[0] if result else 125


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception:
        sys.exit(125)
