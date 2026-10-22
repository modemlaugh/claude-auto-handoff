#!/usr/bin/env python3
# usage: mutation-guard.py --timeout S --cap MB --group-cap MB --ended FILE
#                          [--stats FILE] -- <command>...
#
# runs <command> under a bound, for the mutation gate
# (bin/test-auto-handoff-mutations.sh): a mutated copy of the mod can make
# its suite loop without end, and allocate as it loops. a timeout that kills
# only the process it started leaves the test runner's workers behind, still
# growing; runs of that kind once grew to about 20 GB each and took a whole
# machine down.
#
# so the command starts in a session (and process group) of its own, with a
# variable in its environment that names this run alone (the run's marker),
# which its processes inherit. the guard reads the memory of that group and of
# each process under it by its current parent, every 50 ms (on macOS, a
# process that has left the group is found only by the ps scan, every 0.5 s),
# and of each process found to carry the marker (it looks for the marker every
# 0.5 s). it ends the run on the first of: S seconds; one process over MB
# (--cap); all of them together over MB (--group-cap); on macOS, the machine's
# free memory under 15%; a stop signal to the guard. on every end, a normal
# exit too, it kills with SIGKILL the whole group, each process under it by
# its current parent, each process it saw in the run in the group it was last
# seen in, and each process that carries the marker when the kill reads it,
# and waits up to 10 s until none of those is left (then names any still
# alive). so a process whose marker the guard can read is found even when it
# leaves the group and loses its parent, before any scan sees it or between
# two scans. when ps gives no table (it cannot start: the process limit, no
# memory, no ps; or it starts and fails: it exits other than 0, as when it is
# cut short after its first rows, or its table has no row for the guard, as
# with an unreadable /proc), a ps scan in the run ends it, and the kill goes
# on without the ps table: the group by its id, and each process that carries
# the marker; a process that left the group is then found only by its marker.
#
# the marker is read from the environment a process started with
# (/proc/<pid>/environ on Linux, the process arguments sysctl on macOS), so it
# is not found in a process that started a program without it (env -i), that
# wrote over the memory that holds it, or that the guard may not read (another
# user's). such a process is not found if it also leaves the group and loses
# its parent between two scans (about 50 ms apart; 0.5 s on macOS, where the
# ps scan finds the processes that left), or before any scan: ps shows nothing
# that still ties it to the run.
#
# the measure is the physical footprint on macOS (it counts compressed
# memory, which the resident size leaves out, and compressed memory is what
# runs out there), and the resident size elsewhere.
#
# --stats FILE writes one line at the end: the run's seconds, the most memory
# one process held and the most all of them held together (MB), and how many
# processes it had. it is how the gate's default limits were measured.
#
# exit: the command's own exit status when it ended by itself and no process
# the guard checked was alive after the kill; 124 when the guard ended it, or
# found such a process still alive 10 s after the kill, after writing one line
# to FILE (and to stderr) that says why; 127 when the command could not start;
# 2 for a usage error.
import os, secrets, signal, subprocess, sys, time

POLL = 0.05  # an allocating loop can grow a worker by some GB a second
SCAN = 0.5   # ps, on macOS, for a descendant that left the group
MARK = 0.5   # every process's environment, for the run's marker: it is read
             # whole at the kill, so this cadence bounds only the memory count
SETTLE = 10  # seconds to wait for a killed run to be gone
LOW_MEMORY = 15  # macOS: the machine's free memory, in percent, that ends the run


def usage(why):
    sys.stderr.write(f'mutation-guard: {why}\n')
    sys.stderr.write('usage: mutation-guard.py --timeout S --cap MB --group-cap MB --ended FILE -- <command>...\n')
    sys.exit(2)


def parse(argv):
    if '--' not in argv:
        usage('no command')
    k = argv.index('--')
    opts, command = argv[:k], argv[k + 1:]
    if not command or len(opts) % 2:
        usage('no command, or an option with no value')
    found = dict(zip(opts[::2], opts[1::2]))
    want = ('--timeout', '--cap', '--group-cap', '--ended')
    if len(found) != len(opts) // 2 or sorted(set(found) - {'--stats'}) != sorted(want):
        usage('each of --timeout, --cap, --group-cap and --ended once, and --stats at most once')
    for name in want[:3]:
        if not found[name].isdigit() or int(found[name]) < 1:
            usage(f'{name} is a whole number from 1: {found[name]!r}')
    return (int(found['--timeout']), int(found['--cap']), int(found['--group-cap']), found['--ended'],
            found.get('--stats'), command)


try:  # macOS: the group's members by a system call, and each one's footprint
    import ctypes

    LIBPROC = ctypes.CDLL('/usr/lib/libproc.dylib')
    LIBC = ctypes.CDLL(None)

    class RusageInfo(ctypes.Structure):  # rusage_info_v0, <sys/resource.h>
        _fields_ = [('uuid', ctypes.c_uint8 * 16)] + [(name, ctypes.c_uint64) for name in (
            'user_time', 'system_time', 'pkg_idle_wkups', 'interrupt_wkups', 'pageins', 'wired_size',
            'resident_size', 'phys_footprint', 'proc_start_abstime', 'proc_exit_abstime')]

    LIBC.sysctl.argtypes = [ctypes.POINTER(ctypes.c_int), ctypes.c_uint, ctypes.c_void_p,
                            ctypes.POINTER(ctypes.c_size_t), ctypes.c_void_p, ctypes.c_size_t]
    ARGMAX = ctypes.c_int()  # the most a process's arguments and environment hold
    LIBC.sysctlbyname(b'kern.argmax', ctypes.byref(ARGMAX), ctypes.byref(ctypes.c_size_t(4)), None, 0)
    ARGS = ctypes.create_string_buffer(max(ARGMAX.value, 1 << 20))
except (ImportError, OSError):
    LIBPROC = None  # elsewhere: ps, every poll


def group_now(leader):
    """The ids in the leader's process group (proc_listpids, PROC_PGRP_ONLY)."""
    buffer = (ctypes.c_int * 8192)()
    used = LIBPROC.proc_listpids(2, leader, buffer, ctypes.sizeof(buffer))
    return {buffer[i] for i in range(max(used, 0) // ctypes.sizeof(ctypes.c_int)) if buffer[i]}


def free_memory():
    """macOS: the machine's free memory in percent, or None."""
    if LIBPROC is None:
        return None
    value, size = ctypes.c_int(), ctypes.c_size_t(ctypes.sizeof(ctypes.c_int))
    if LIBC.sysctlbyname(b'kern.memorystatus_level', ctypes.byref(value), ctypes.byref(size), None, 0) != 0:
        return None
    return value.value


def candidates():
    """The ids of the processes whose environment the guard may read: this
    user's on macOS (proc_listpids, PROC_UID_ONLY), every one in /proc
    elsewhere."""
    if LIBPROC is None:
        try:
            return [int(name) for name in os.listdir('/proc') if name.isdigit()]
        except OSError:
            return []
    uid, step = os.geteuid(), ctypes.sizeof(ctypes.c_int)
    buffer = (ctypes.c_int * (max(LIBPROC.proc_listpids(4, uid, None, 0), 0) // step + 1024))()
    used = LIBPROC.proc_listpids(4, uid, buffer, ctypes.sizeof(buffer))
    return [buffer[i] for i in range(max(used, 0) // step) if buffer[i]]


def procargs_environment(data):
    """The environment in a KERN_PROCARGS2 buffer: argc, the program's path,
    the zeros that pad it, argc arguments, then the environment up to an empty
    entry."""
    if len(data) < 4:
        return []
    argc, items = int.from_bytes(data[:4], sys.byteorder), data[4:].split(b'\0')
    k = 1
    while k < len(items) and not items[k]:
        k += 1
    env = []
    for item in items[k + argc:]:
        if not item:
            break
        env.append(item)
    return env


def environment(pid):
    """The entries of the environment a process started with, or none when it
    cannot be read (gone, a zombie, or another user's)."""
    if LIBPROC is None:
        try:
            with open(f'/proc/{pid}/environ', 'rb') as f:
                return f.read().split(b'\0')
        except OSError:
            return []
    size = ctypes.c_size_t(len(ARGS))
    mib = (ctypes.c_int * 3)(1, 49, pid)  # CTL_KERN, KERN_PROCARGS2
    if LIBC.sysctl(mib, 3, ARGS, ctypes.byref(size), None, 0) != 0:
        return []
    return procargs_environment(ctypes.string_at(ARGS, size.value))


def marked(entry, kill=False):
    """The processes whose environment holds the run's marker entry. with
    kill, each is killed in the pass that read its marker, so an id the system
    has given to another process is left alone."""
    found = set()
    for pid in candidates():
        if entry in environment(pid):
            found.add(pid)
            if kill:
                try:
                    os.kill(pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    pass
    return found


def processes():
    """Each live process: pid -> (ppid, pgid, resident bytes). a zombie is
    dead: it holds no memory, and waits only for its parent to reap it. a ps
    that exits other than 0 (cut short after its first rows: killed, no
    memory), or a table without this guard in it (a ps that printed nothing:
    an unreadable /proc), is no table, and raises, as a ps that cannot start
    does."""
    run = subprocess.run(['ps', '-A', '-o', 'pid=,ppid=,pgid=,rss=,stat='], capture_output=True, text=True)
    out = {}
    for row in run.stdout.split('\n'):
        f = row.split()
        if len(f) == 5 and all(x.isdigit() for x in f[:4]) and not f[4].startswith('Z'):
            out[int(f[0])] = (int(f[1]), int(f[2]), int(f[3]) * 1024)
    if run.returncode != 0 or os.getpid() not in out:
        raise OSError(f'ps gave no table (exit {run.returncode})')
    return out


def table():
    """processes(), or None when ps gives no table (it cannot start, or it
    starts and fails): the cleanup goes on without it."""
    try:
        return processes()
    except OSError:
        return None


def members(leader, procs):
    """The leader's group and every descendant of it (one may have left the
    group), among procs."""
    found = {pid for pid, (_, pgid, _) in procs.items() if pgid == leader}
    if leader in procs:
        found.add(leader)
    grew = True
    while grew:
        grew = False
        for pid, (ppid, _, _) in procs.items():
            if ppid in found and pid not in found:
                found.add(pid)
                grew = True
    return found


def size(pid, procs):
    """A process's memory in bytes; 0 once it is gone."""
    if LIBPROC is not None:
        info = RusageInfo()
        if LIBPROC.proc_pid_rusage(pid, 0, ctypes.byref(info)) == 0:
            return info.phys_footprint
        return 0
    return procs.get(pid, (0, 0, 0))[2]


def still_ours(seen, procs):
    """The processes seen in the run that are alive in the group they were
    seen in: an id the system has given to another process is left alone."""
    return {pid for pid, pgid in seen.items() if pid in procs and procs[pid][1] == pgid}


def kill_all(leader, pids):
    for target in [-leader] + sorted(pids):
        try:
            os.kill(target, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass


def main():
    timeout, cap_mb, group_cap_mb, ended_file, stats_file, command = parse(sys.argv[1:])
    stopped = []
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, lambda signum, _frame: stopped.append(signum))
    try:
        os.remove(ended_file)
    except FileNotFoundError:
        pass
    cap, group_cap = cap_mb * 2 ** 20, group_cap_mb * 2 ** 20
    marker = f'MUTATION_GUARD_RUN_{secrets.token_hex(8)}'  # a guard run under another adds its own
    entry = f'{marker}=1'.encode()
    started = time.time()
    try:
        child = subprocess.Popen(command, stdin=subprocess.DEVNULL, start_new_session=True,
                                 env=dict(os.environ, **{marker: '1'}))
    except OSError as error:
        sys.stderr.write(f'mutation-guard: could not start {command[0]}: {error}\n')
        return 127
    leader = child.pid
    seen = {leader: leader}  # pid -> the group it was seen in
    ended, ended_at, peak_one, peak_all = None, None, 0, 0

    # the leader's end, seen without reaping it: until the group is killed,
    # the leader's id, which is the group's, cannot be given to another.
    def running():
        return os.waitid(os.P_PID, leader, os.WEXITED | os.WNOHANG | os.WNOWAIT) is None

    procs, scanned, scanned_members = {}, 0.0, set()
    swept, tagged, ever_tagged = 0.0, set(), set()
    try:
        while running():
            now = time.time()
            if LIBPROC is None or now - scanned >= SCAN:
                procs, scanned = processes(), now
                scanned_members = members(leader, procs)
                # each scan records the group a process is in now: one that
                # calls setsid is still the run's if a scan sees it in its new
                # group while it still has its parent in the run.
                seen.update((pid, procs[pid][1]) for pid in scanned_members)
            listed = group_now(leader) if LIBPROC is not None else set()
            seen.update((pid, leader) for pid in listed if pid not in seen)
            if now - swept >= MARK:
                tagged, swept = marked(entry), now
                ever_tagged |= tagged
            sizes = [size(pid, procs) for pid in scanned_members | listed | tagged]
            one, together = max(sizes, default=0), sum(sizes)
            peak_one, peak_all = max(peak_one, one), max(peak_all, together)
            if one > cap:
                ended = f'a process of the run passed the memory cap of {cap_mb} MB (MUTATION_CAP)'
            elif together > group_cap:
                ended = f'the run passed the memory cap of {group_cap_mb} MB for all its processes (MUTATION_GROUP_CAP)'
            elif (level := free_memory()) is not None and level < LOW_MEMORY:  # None: no reading
                ended = f"the machine's free memory fell under {LOW_MEMORY}%"
            elif now - started > timeout:
                ended = f'the run passed its time limit of {timeout} s (MUTATION_TIMEOUT)'
            elif stopped:
                ended = f'the guard was stopped (signal {stopped[0]})'
            if ended:
                ended_at = now
                break
            time.sleep(POLL)
    except Exception as error:  # the guard's own failure: the run still ends below
        ended, ended_at = f'the guard failed: {error!r}', time.time()
    finally:
        # on every end, a normal exit too: a worker the runner left is killed
        # with the rest when the guard can still tie it to the run (see the
        # top), and each process that carries the marker is killed as its
        # marker is read. the table is read first, so the walk sees each
        # descendant under its parent before the group dies.
        killed_at = time.time()
        procs = table()  # None: no process is tied to the run by the table
        kill_all(leader, set() if procs is None else members(leader, procs) | still_ours(seen, procs))
        marked(entry, kill=True)
        child.wait()
        left, checked = set(), killed_at
        while time.time() - killed_at < SETTLE:
            procs, checked = table(), time.time()
            tied = set() if procs is None else (members(leader, procs) - {leader}) | still_ours(seen, procs)
            left = tied | marked(entry, kill=True)
            if not left:
                break
            kill_all(leader, tied)
            time.sleep(0.1)
        if left:
            ended = (ended or 'the run ended') + f'; processes still alive after the kill: {sorted(left)}'
            ended_at = ended_at or killed_at
    if stats_file:
        with open(stats_file, 'w') as f:
            f.write(f'{time.time() - started:.1f}\t{peak_one // 2 ** 20}\t{peak_all // 2 ** 20}\t{len(set(seen) | ever_tagged)}\n')
    if ended is None:
        if procs is None:  # the run ended by itself; the cleanup's last look had no table
            sys.stderr.write(f'mutation guard: the run ended by itself; {checked - killed_at:.1f} s after the kill, ps '
                             f'gave no table, so only the processes carrying its marker where the guard may read it '
                             f'were checked, and none was alive\n')
        return child.returncode
    # what the guard checked: the run's group, each process under it by its
    # current parent, each process it saw in the run, in the group it was last
    # seen in, and each process that carries the run's marker where the guard
    # may read it. a process outside all four is not checked (see the top).
    line = f'mutation guard: ended the run after {ended_at - started:.1f} s: {ended}'
    if not left and procs is None:
        line += (f'; {checked - killed_at:.1f} s after the kill, ps gave no table, so only the processes carrying its '
                 f'marker where the guard may read it were checked, and none was alive')
    elif not left:
        line += (f'; {checked - killed_at:.1f} s after the kill, no process in its group, under it by its current '
                 f'parent, seen in it and still in the group it was last seen in, or carrying its marker where the guard '
                 f'may read it was alive')
    sys.stderr.write(line + '\n')
    with open(ended_file + '.tmp', 'w') as f:
        f.write(line + '\n')
    os.replace(ended_file + '.tmp', ended_file)
    return 124


if __name__ == '__main__':
    sys.exit(main())
