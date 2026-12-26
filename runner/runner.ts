// The Shuimu runner offers this machine to projects, as a node offers itself to a Slurm cluster. It registers
// with the token its owner made under Settings → Runners, leases jobs (batch scripts whose #SBATCH limits the site has
// already checked), runs each in a fresh directory with Slurm's environment, stops it at its --time, and sends back
// the log, the files the job left in its submit directory, and the exit code. It only connects out. With Docker (the
// default when it is installed) every job gets a throwaway container with no network and its CPU and memory limits;
// `--sandbox none` runs jobs directly, only for machines and code you trust.
//
// With --review, the runner also runs the site's maintainer, for projects that ask for it: one model call for each pull
// request into a default branch once its checks are in (merge, ask for changes, close, or ask for a reproduction; and
// ci/docs, whether the repository's documents stay in order), and one for each new issue an agent opens (kept, or a
// repeat of an open one) and each issue of a request (kept, or screened out); on a request's deliveries its decision is
// advice to the requester. Its instructions come from the site with each reading; the model (--maintain-model) is
// called with the key in this machine's environment (ANTHROPIC_API_KEY, or ANTHROPIC_AUTH_TOKEN with ANTHROPIC_BASE_URL
// for a gateway), which neither the site nor any job ever sees. `--maintain-model demo` reads nothing and needs no key,
// for a demo site: it lets every issue through as one session's work, saying so, and leaves deliveries unread.
//
//   node runner.ts --server https://example.org --token ss_runner_… [--name lab-gpu] [--sandbox docker|k8s|none] [--jobs 2] [--batch 1]
//                  [--checks 1] [--readings 4] [--cpus 64] [--gpus 1 | --gpu-ids 0,3] [--tables 16] [--source-cache 40g] [--build-cache 200g] [--source-git] [--review [--maintain-model claude-haiku-4-5] [--maintain-tokens 8000] [--maintain-tokens-max 24000] [--maintain-effort low] [--maintain-agent advise|decide] [--maintain-look-model M] [--maintain-fallback-model M] [--maintain-day-tokens N]] [--disk 10g] [--min-free 50g] [--keep-images 3d]
//   (--maintain-tokens is the room a reading's answer gets. On models that always think, the thinking is counted in
//   it: a reading of an archived run spent 1,500 on thinking alone and gave no answer (11-10). --maintain-effort is
//   sent as output_config.effort to models that take it, for a shorter think; leave it out for those that do not.
//   An answer that still ran out of room is asked once more with more, as much as the model's speed lets it write in
//   time and at most --maintain-tokens-max (three times as much unless given), and then given up. --maintain-agent has a reading that one call cannot settle look further with tools: the
//   commit's files, read through the site, and, with --sandbox docker, commands run on a copy of them with no network.
//   advise says what it finds beside the first reading's decision; decide makes its decision the reading's)
//   (--maintain-look-model is the model a look is asked with, the first reading's unless given; --maintain-fallback-model
//   is asked once where the reading's model declined or twice gave no answer in the form asked; --maintain-day-tokens
//   is how many tokens, in and out, its readings may take in one UTC day: past it readings wait in the queue until the
//   day ends, and none fails for it)
//   (--disk 10g is what one job may write in all, in its folder and its container: past it the job is stopped and says
//   so. No limit unless given)
//   (--min-free 50g is the room it leaves free on the disks jobs write to: its temporary folder, the build cache and
//   Docker's. Before each lease it asks how much is free, less what the jobs running here are still to write (each is
//   expected to write as much as the most a job of its repository and image wrote here lately, or 20 GB where none
//   has run yet, --disk if less); where that leaves less than one more job's share above it, it leases no job, only tables,
//   until a job ends or room comes back, and says so. Off unless given: --jobs and --checks alone bound what runs, and
//   12-09 twenty-odd Lean checks of 10 to 38 GB each filled a 1 TB disk. How full the fullest of those disks is goes
//   to the site with each lease, which tells the people on duty past 90%)
//   (--keep-images 3d: with Docker, an old version of an image goes once a newer version of it has run a job here and
//   none has run on the old one for that long (0 keeps them all): old versions, 15 to 65 GB each, filled the check
//   machines' disks along with the jobs' files, 12-09)
//   (--jobs N runs N at a time; on a maintainer's runner with more than one, batch jobs leave a quarter of them, at
//   least one, to checks and reviews, unless it takes neither (--checks 0, no --review). --batch B runs at most B of
//   the N as batch jobs, and --checks M at most M as checks (no limit unless given): the rest wait in the queue while
//   the other kind takes the places they leave, so --jobs 24 --batch 16 --checks 8 offers exactly 16 and 8; --readings R
//   likewise holds the maintainer's readings to R at once, so that checks always find a place. Tables,
//   games played live, mostly wait on their players: up to --tables of them run beside those, holding no job's place)
//   (--cpus C is what its jobs hold between them, as a Slurm node's CPUs: a job holds the CPUs it asked for while it
//   runs, and one that needs more than are free waits in the queue, so jobs never ask the machine for more than C at
//   once (tables and reviews hold none); keep the rest for what else runs here. Without it they hold none, and only
//   --jobs limits them)
//   (--source-cache 40g keeps the files it fetched for batch jobs, up to that size (bytes, or k, m, g, t; absent or 0:
//   nothing is kept): in $SHUIMU_RUN_DIR/source-cache, or without that variable in scienceslack-source-cache-<user id>
//   under the system's temporary directory, a folder of this user's alone. A batch job's files are its commit's whole
//   tree, so the next job of the same commit unpacks what was kept and asks the site for nothing; the least recently
//   used go once the size is passed, and what is kept outlives the runner. A check's files depend on what the site
//   plans for it, and are fetched every time)
//   (--build-cache 200g keeps Lean projects' builds between jobs, up to that size (bytes, or k, m, g, t; absent or 0:
//   nothing is kept): in $SHUIMU_RUN_DIR/build-cache, or without that variable in scienceslack-build-cache-<user id>
//   under the system's temporary directory, one folder for each repository's default branch and one for each branch
//   (buildCacheFor, below). A job's container gets a copy of its branch's folder, or of main's, at /cache as
//   BUILD_CACHE, and a check that reads it (scripts/lean-ci/build.py: the commit's build, never the approved one)
//   compiles only what changed since instead of the closure the image's own build leaves stale (12-07:
//   yang-mills-mass-gap's branches each rebuilt it, holding 64 of 84 fleet places while other projects waited). The
//   copies are reflinks where the filesystem has them; without, each is a whole copy, and the flag is not worth it.
//   What a job adds to its folder counts against --disk. A check that does not ask is given it all the same, and
//   ignores it. A folder no job used for a day goes, and past the size the least recently used branches; what is kept
//   outlives the runner)
//   (--source-git takes a batch job's files, and the commit a check judges when the site gave it no plan, from a
//   mirror of the repository on this machine instead: a bare repository in $SHUIMU_RUN_DIR/source-git/<owner>/<repo>.git,
//   or without that variable in scienceslack-source-git-<user id> under the system's temporary directory, also this
//   user's alone, fetched from the site's git address, with no credential, when it lacks the job's commit, so that only
//   new objects cross the line. Its first fetch brings the whole repository, every branch with its history. A mirror
//   grows with its repository: the runner removes none and runs no git gc (git packs it by itself after a fetch).
//   Where the mirror cannot give the commit (it is on no branch, the site refuses the read, git is missing, a fetch
//   fails or takes over ten minutes), the files come from the site as without the flag, through --source-cache when
//   that is on)
//   (the token can also come from SCIENCESLACK_RUNNER_TOKEN, which keeps it out of the process list)
//   (--sandbox k8s runs each job as a pod of a Kubernetes cluster instead of a container here (podChild, below), with
//   kubectl as this machine's KUBECONFIG has it: --k8s-namespace, the namespace; --k8s-pvc, a ReadWriteMany volume
//   claim that this machine also mounts at --k8s-stage, where the jobs' folders are made (under --k8s-dir, shuimu-runner
//   unless given) and each pod mounts its own folder alone at /work; --k8s-registry, the prefix its images are pulled
//   by (shuimu-pnp-lean:603053dc becomes <prefix>/shuimu-pnp-lean:603053dc); --k8s-node-selector key=value[,key=value],
//   where its pods may run; --k8s-disk, the node disk each pod asks for (20g unless given; --disk, or twice this, is
//   its limit); --k8s-wait, the minutes a pod may wait for room in the namespace's quota and for its node and image
//   (30 unless given), past which the job ends as one its machine lost and the site runs it again, as it does a job
//   whose pod went with its node. Its pods have no GPUs and no tables (a game played live talks on its standard input);
//   --build-cache keeps each branch's build on the volume as one file (podCacheFor); --k8s-stage-at-once, how many jobs it
//   writes to the volume at a time (24 unless given); --k8s-cpu-burst, a multiple of its CPUs a pod may use while its node
//   has them idle (2 unless given), --k8s-cpu-max, the most CPUs one pod may so use (8 unless given); with --k8s-dlake,
//   --k8s-peer-cpu, the most CPUs a DistriLake peer may use (4), --k8s-dlake-slots, its compile slots per pod (4),
//   --k8s-tune FILE, each project's own of these (scripts/k8s-tune.ts writes it each day), and --k8s-usage FILE, where
//   each pod's use is written as it ends, for that script)
// SIGTERM or SIGINT stops it: it leases nothing more, stops the jobs it runs, sends back what they left with a line
// that says why, ends them (as failed: they could not finish here), and exits; a second signal exits at once.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { cpus, homedir, hostname, platform, tmpdir, totalmem } from 'node:os'
import { rm } from 'node:fs/promises'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { StringDecoder } from 'node:string_decoder'

const arg = (name: string, fallback = '') => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const server = arg('server').replace(/\/+$/, '')
const token = arg('token', process.env.SCIENCESLACK_RUNNER_TOKEN ?? '')
// Docker is asked about only when no sandbox is named, and briefly: a stuck daemon would hold the runner here.
const sandbox = arg('sandbox') || (spawnSync('docker', ['version'], { stdio: 'ignore', timeout: 10_000 }).status === 0 ? 'docker' : '')
const pollMs = Number(arg('poll', '3000'))
const slots = Math.max(1, Number(arg('jobs', '1')) || 1)
// at most this many of them batch jobs, and this many checks: the site keeps to them as it leases, from what the runner
// registers
const cap = (name: string) => (arg(name) === '' ? null : Number(arg(name)))
const batchPlaces = cap('batch'), checkPlaces = cap('checks')
// and with --readings R at most R readings of the maintainer's: one that looks further holds a place for minutes, and a
// burst of them held every place while checks waited (the Tokyo rehearsal, 11-30: eight at once, no check started)
const readingPlaces = cap('readings')
// The GPUs this runner hands out, each to one job at a time (`--gpu-ids 0,1,3`, or the first N of `--gpus N`). Each
// lease says how many are free, so the site gives no job that needs more; one an older site gives anyway waits for
// them here, keeping its lease, until they are free or it is cancelled.
const gpuIds = (arg('gpu-ids') ? arg('gpu-ids').split(',').map(s => s.trim()) : Array.from({ length: Number(arg('gpus', '0')) || 0 }, (_, i) => String(i))).filter(Boolean)
const gpuFree = [...gpuIds]
const tables = arg('sandbox') === 'k8s' ? 0 : Math.max(0, Number(arg('tables', '16')) || 0)
// the CPUs jobs hold between them (--cpus, none unless given): each lease says how many are free, so the site gives no
// job that needs more
const cpuCap = Math.max(0, Number(arg('cpus')) || 0)
let cpusHeld = 0
const cpusFree = () => (cpuCap ? cpuCap - cpusHeld : Infinity)
const reviewing = process.argv.includes('--review')
const maintainModel = arg('maintain-model', 'claude-haiku-4-5') // e.g. a fast model like dsv4.1flash; demo: no model
const demoReader = maintainModel === 'demo'
const maintainTokens = Number(arg('maintain-tokens', '8000')) || 8000
const maintainEffort = arg('maintain-effort', '')
// an answer that ran out of room is asked once more with at most this much (three times --maintain-tokens unless
// given), and then given up: asked a third time as it was, it would end the same way, each try a whole paid call
const maintainTokensMax = Math.max(maintainTokens, Number(arg('maintain-tokens-max')) || maintainTokens * 3)
// --maintain-agent: a reading that one call cannot settle looks further with tools (look, below). advise: what it finds
// is said beside the first reading's decision, which stands; decide: its decision is the reading's. Off unless given.
const maintainAgent = (['advise', 'decide'] as const).find(x => x === arg('maintain-agent')) ?? null
// --maintain-look-model: the model a reading that looks further is asked with (the first reading's, unless given): a
// look is many calls on a question one call could not settle, and may want a stronger model than the first reading's.
// --maintain-fallback-model: asked once where the reading's own model declined to read or twice gave no answer in the
// form asked (none unless given). Not where it ran out of room or was not reached: those end as before.
const lookModel = arg('maintain-look-model', maintainModel)
const fallbackModel = arg('maintain-fallback-model')
// --maintain-day-tokens: the tokens, in and out, this reviewer's readings may take in one UTC day (none unless given).
// Past it, it takes no reading until the day ends: they wait in the queue, none fails (spent, below).
const dayTokens = Math.max(0, Number(arg('maintain-day-tokens')) || 0)
// --source-cache: how much of what batch jobs fetched is kept, and where (stored, below); 0 keeps nothing
// a size as its flags give it: bytes, or k, m, g, t (NaN for anything else)
const sizeOf = (text: string) => { const m = /^(\d+(?:\.\d+)?)([kmgt]?)b?$/i.exec(text); return m ? Math.floor(Number(m[1]) * 1024 ** ' kmgt'.indexOf(m[2].toLowerCase())) : NaN }
const cacheBytes = sizeOf(arg('source-cache', '0'))
// --build-cache: what the Lean images' prebuilt .lake/build may use on this machine, kept between jobs (0, unless
// given); seeded from the image, one folder per repository and image, a job at a time (cached, below)
const buildCacheBytes = sizeOf(arg('build-cache', '0'))
// --disk: what one job may write in all (0, unless given: no limit), looked at as it runs (written, below)
const diskBytes = sizeOf(arg('disk', '0'))
// --min-free: the room left free on the disks jobs write to (0, unless given: none is kept), asked before each lease
// (roomy, below)
const minFree = sizeOf(arg('min-free', '0'))
// --keep-images: how long a version of an image no job has run on stays once a newer version of it has run here (3d,
// unless given; 0 keeps every one), with Docker (pruneImages, below)
const keepImagesMs = (() => { const m = /^(\d+(?:\.\d+)?)([dh])$/.exec(arg('keep-images', '3d')); return arg('keep-images') === '0' ? 0 : m ? Number(m[1]) * (m[2] === 'd' ? 86_400_000 : 3_600_000) : NaN })()
const cacheDir = process.env.SHUIMU_RUN_DIR ? join(process.env.SHUIMU_RUN_DIR, 'source-cache') : join(tmpdir(), `scienceslack-source-cache-${process.getuid?.() ?? 'user'}`)
const buildCacheDir = process.env.SHUIMU_RUN_DIR ? join(process.env.SHUIMU_RUN_DIR, 'build-cache') : join(tmpdir(), `scienceslack-build-cache-${process.getuid?.() ?? 'user'}`)
// --source-git: batch jobs' files come from mirrors of their repositories, kept here (mirrored, below)
const sourceGit = process.argv.includes('--source-git')
const gitDir = process.env.SHUIMU_RUN_DIR ? join(process.env.SHUIMU_RUN_DIR, 'source-git') : join(tmpdir(), `scienceslack-source-git-${process.getuid?.() ?? 'user'}`)
const modelUrl = (process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(/\/+$/, '').replace(/\/v1$/, '')
const modelAuth: Record<string, string> | null = process.env.ANTHROPIC_API_KEY ? { 'x-api-key': process.env.ANTHROPIC_API_KEY }
  : process.env.ANTHROPIC_AUTH_TOKEN ? { authorization: `Bearer ${process.env.ANTHROPIC_AUTH_TOKEN}` } : null
if (reviewing && !modelAuth && !demoReader) {
  console.error('--review needs a model key in this runner’s environment: ANTHROPIC_API_KEY, or ANTHROPIC_AUTH_TOKEN (with ANTHROPIC_BASE_URL for a gateway).')
  process.exit(2)
}
if (!server || !token || [batchPlaces, checkPlaces, readingPlaces].some(n => n != null && !(Number.isInteger(n) && n >= 0))) {
  console.error('usage: node runner.ts --server <site url> --token <runner token> [--name <name>] [--sandbox docker|none] [--jobs N] [--batch B] [--checks M] [--cpus C] [--gpus N | --gpu-ids 0,3]')
  process.exit(2)
}
for (const [flag, n] of [['source-cache', cacheBytes], ['build-cache', buildCacheBytes], ['disk', diskBytes], ['min-free', minFree]] as const) if (Number.isNaN(n)) {
  console.error(`--${flag} takes a size such as 40g (bytes, or k, m, g, t), not "${arg(flag)}".`)
  process.exit(2)
}
if (Number.isNaN(keepImagesMs)) {
  console.error(`--keep-images takes a time such as 3d or 72h, or 0, not "${arg('keep-images')}".`)
  process.exit(2)
}
if (sandbox !== 'docker' && sandbox !== 'k8s' && sandbox !== 'none') {
  console.error(sandbox ? `Unknown sandbox "${sandbox}".` : 'Docker is not available. Install it, or pass --sandbox none to run jobs directly on this machine (only for code you trust).')
  process.exit(2)
}
// --sandbox k8s: where its pods run and what they mount (podChild, below)
const k8s = sandbox === 'k8s'
const k8sNamespace = arg('k8s-namespace', 'default')
const k8sPvc = arg('k8s-pvc')
const k8sStage = arg('k8s-stage')
const k8sSub = arg('k8s-dir', 'shuimu-runner').replace(/^\/+|\/+$/g, '')
const k8sRegistry = arg('k8s-registry').replace(/\/+$/, '')
const k8sNodes = Object.fromEntries(arg('k8s-node-selector').split(',').filter(Boolean).map(kv => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]))
const k8sDisk = sizeOf(arg('k8s-disk', '20g'))
// how many jobs this machine writes to the shared volume at a time (--k8s-stage-at-once): 12-17 a burst of ~300 BSD checks
// had 198 tar writers on the NAS from the site's machine at once, its load past 130 in I/O wait; the rest wait their turn,
// keeping their leases, and the first ones start sooner
const k8sStageAtOnce = Math.max(1, Number(arg('k8s-stage-at-once', '24')) || 24)
// what a pod may use above the CPUs it asks for, while its node has them idle (--k8s-cpu-burst, a multiple; --k8s-cpu-max,
// the most one pod may have, the namespace's limit for one container): 12-17 a Riemann build that holds four CPUs took
// 2,780 s on a spot node others shared, 1,100 to 1,300 on a machine of our own nobody else used. It is asked for, and
// counted against the namespace's quota of CPU limits, as it is: a check is placed by what it asks, and runs faster when
// its node has more to give.
const k8sCpuBurst = Math.max(1, Number(arg('k8s-cpu-burst', '2')) || 2), k8sCpuMax = Math.max(1, Number(arg('k8s-cpu-max', '8')) || 8)
const podCpuLimit = (cpus: number) => String(Math.max(cpus, Math.min(k8sCpuMax, cpus * k8sCpuBurst)))
let staging = 0
// the jobs waiting for a turn, newest first: a push is newer than the backlog a sweep queued (12-17: 8,300 checks on old
// branches held 180 of the runner's 200 places while new pushes waited behind them)
const waitingStage = new Set<number>()
const stageTurn = (id: number) => staging < k8sStageAtOnce && [...waitingStage].filter(w => w > id).length < k8sStageAtOnce - staging
// --k8s-isolated: the cluster keeps its pods (label app=shuimu-runner) from one another and from the network, but for the
// namespace's proxy, as a NetworkPolicy the platform keeps. Said by the person who starts it, as nothing here can see
// it; only then is it a sandbox for a stranger's code (a trial, a look's commands), as Docker's --network none is.
const k8sIsolated = process.argv.includes('--k8s-isolated')
const k8sWaitMs = Number(arg('k8s-wait', '30')) * 60_000
// --k8s-dlake FILE: DistriLake (github.com/TitiSkywalker/DistriLake, with Shuimu's plan and adopt) compiles a Lean
// check's plain `lake build` across pods when it has much to compile. FILE is the distrilake binary on the volume
// (under --k8s-stage). Every check pod whose image has an elan toolchain gets DLAKE_LAKE in place of the toolchain's
// lake: the first such build plans from the record its kept build carries (.lake/build/shuimu.dlake), and when at
// least --k8s-dlake-min modules are left asks for one pod per --k8s-dlake-per of them, at most --k8s-dlake-pods,
// with half their CPUs as compile slots each (8 CPUs, 4 slots); fewer than make two pods are DistriLake's on the job's
// own pod. The runner starts the peers (the same job, its same files and kept build, run until that build, which they
// join and leave); the build goes on with those that came in --k8s-dlake-wait seconds, or is Lake's alone with none. Lake then builds as it always does, and the check reads
// Lake's own: DistriLake only compiled first what Lake finds current. A build Lake did alone is recorded too (adopt),
// so the next one plans from it. A check's pods are then out of --k8s-isolated's isolation (they talk to one another
// on 8765, with a secret of the job's); a trial (ci/trial) keeps it and never asks for peers.
const k8sDlake = arg('k8s-dlake', '').replace(/^\/+/, '')
const dlakePods = Math.max(1, Number(arg('k8s-dlake-pods', '16')) || 16)
const dlakeMin = Math.max(1, Number(arg('k8s-dlake-min', '200')) || 200)
const dlakePer = Math.max(1, Number(arg('k8s-dlake-per', '150')) || 150)
const dlakeWait = Math.max(30, Number(arg('k8s-dlake-wait', '600')) || 600)
// a pod's compile slots (--k8s-dlake-slots, 4 unless given), and the most CPUs a peer may use (--k8s-peer-cpu, 4 unless
// given). A peer only compiles, in its slots: 12-17 peers held 8 CPUs each against the quota and used 2 to 3, and a burst
// of big builds filled the quota with them. The job's own pod keeps --k8s-cpu-burst's: it may build alone, as Lake.
const dlakeSlotsArg = Math.max(1, Number(arg('k8s-dlake-slots', '4')) || 4)
const k8sPeerCpu = Math.max(1, Number(arg('k8s-peer-cpu', '4')) || 4)
// --k8s-tune FILE: what scripts/k8s-tune.ts made of the pods' use (--k8s-usage), each day, for each project and for all
// ({ default: {...}, projects: { 'owner/name': {...} } }, each of main_cpu, peer_cpu, slots, per, pods); read again for
// each check when it changed, so a new day's settings need no restart. What it does not say is the flags'.
const k8sTune = arg('k8s-tune', '')
// --k8s-usage FILE: a line of JSON for each pod of a check as it ends (what it held, what it used of the CPUs, how long the
// kernel held it back at its limit, and how DistriLake built), what scripts/k8s-tune.ts reads
const k8sUsage = arg('k8s-usage', '')
type Tune = { main_cpu?: number; peer_cpu?: number; slots?: number; per?: number; pods?: number }
let tuneRead: { at: number; v: { default?: Tune; projects?: Record<string, Tune> } } = { at: -1, v: {} }
function tuneFor(job: Job) {
  if (k8sTune) try {
    const at = statSync(k8sTune).mtimeMs
    if (at !== tuneRead.at) tuneRead = { at, v: JSON.parse(readFileSync(k8sTune, 'utf8')) }
  } catch {}
  const t: Tune = { ...(tuneRead.v.default ?? {}), ...(tuneRead.v.projects?.[job.repo] ?? {}) }
  const n = (x: unknown, d: number, lo: number, hi: number) => Number.isFinite(Number(x)) && Number(x) >= 1 ? Math.min(hi, Math.max(lo, Math.floor(Number(x)))) : d
  const main = n(t.main_cpu, Number(podCpuLimit(job.cpus)), job.cpus, Math.max(job.cpus, k8sCpuMax)), peer = n(t.peer_cpu, k8sPeerCpu, 1, k8sCpuMax)
  return { main, peer, slots: n(t.slots, dlakeSlotsArg, 1, 64), per: n(t.per, dlakePer, 1, 100_000), pods: n(t.pods, dlakePods, 1, 64) }
}
if (k8s) {
  const why = !k8sPvc || !k8sStage ? '--sandbox k8s needs --k8s-pvc (the volume claim its pods mount) and --k8s-stage (where this machine mounts that volume).'
    : !existsSync(k8sStage) ? `--k8s-stage ${k8sStage} is no folder here.`
    : Number.isNaN(k8sDisk) || !(k8sWaitMs > 0) ? '--k8s-disk takes a size such as 20g, and --k8s-wait a number of minutes.'
    : Object.keys(k8sNodes).some(k => !k) ? '--k8s-node-selector takes key=value, separated by commas.'
    : k8sDlake && !existsSync(join(k8sStage, k8sDlake)) ? `--k8s-dlake ${k8sDlake} is not on the volume (${join(k8sStage, k8sDlake)}).`
    : spawnSync('kubectl', ['version', '--client'], { stdio: 'ignore', timeout: 10_000 }).status !== 0 ? 'kubectl is not available here.' : ''
  if (why) {
    console.error(why)
    process.exit(2)
  }
  mkdirSync(join(k8sStage, k8sSub, 'jobs'), { recursive: true })
}
// What it keeps of jobs' files (--source-cache, --source-git) is this user's alone. Under a temporary directory every
// user writes in, a folder another user made first, or a link, let them read private projects' trees and put files of
// their own under the name of another's commit, which a job then ran. Each is made for this user (0700), its modes
// narrowed if it was made before, and refused when it is a link or someone else's; what is kept in it is 0600.
for (const dir of [...(cacheBytes ? [cacheDir] : []), ...(sourceGit ? [gitDir] : [])]) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const is = lstatSync(dir)
  if (!is.isDirectory() || (process.getuid && is.uid !== process.getuid())) {
    console.error(`${dir} is ${is.isDirectory() ? "another user's folder" : 'no folder'}: this runner keeps jobs' files only in a folder of its own user. Remove it, or set SHUIMU_RUN_DIR.`)
    process.exit(2)
  }
  if (is.mode & 0o077) chmodSync(dir, 0o700)
}

type Text = { number: number; title: string; body: string }
type Checks = { context: string; state: string; description: string }[]
// request: the project is someone's request (its scienceslack.json has a request block)
type Maintain = { project: string; request?: boolean; system: string } & ({
  kind: 'pull'; commit: string; statement: string | null; diff: string
  pull: { number: number; title: string; body: string; author: string | null; head: string; base: string }
  issue: Text | null; checks: Checks; said: { kind: string; by: string; body: string }[]
  docs: { count: number; total_kb: number; caps: string; files: { path: string; size: number }[] }
  guidance?: string | null // the project's section for its maintainer, from AGENTS.md as approved
  // how much of the change it is shown, and what a reading that looks further is told and allowed (src/jobs.ts maintainerMaterial)
  seen?: { shown: number; total: number; files: number; cut: string[]; hidden: string[]; docs: boolean }
  // advised: a look of this head under these rules has advised already
  look?: { system: string; steps: number; seconds: number; first: boolean; cut: boolean; image: string; run: boolean; cpus: number; mem_mb: number; advised?: boolean }
} | { kind: 'issue'; issue: Text & { author: string | null }; parent: Text | null; open: Text[]; statement?: string | null }
  // a reading the site words itself: its text is asked as given and its answer goes back whole (the site checks it)
  | { kind: string; text: string; what: string; system: string; needs?: string[] }) // what: its name in the log; needs: the keys its answer must have
type Job = {
  id: number; token: string; kind: 'batch' | 'check' | 'review' | 'room'; name: string; repo: string; branch: string | null; default_branch?: string; code: string; input: string | null; metrics: string | null
  script: string; script_args?: string[]; cwd: string; time: number; cpus: number; mem_mb: number; gpus: number; partition: string; output: string; image: string; setup: string; route_dir: string; checkpoint?: number | null
  maintain?: Maintain | null
  room?: { seats: Record<string, unknown> }
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
type Sent = { method?: string; body?: BodyInit; json?: object; signal?: AbortSignal }
const call = (path: string, auth: string, o: Sent = {}) =>
  fetch(server + path, {
    method: o.method ?? (o.body != null || o.json ? 'POST' : 'GET'),
    headers: { authorization: auth, ...(o.json ? { 'content-type': 'application/json' } : {}) },
    body: o.json ? JSON.stringify(o.json) : o.body,
    signal: o.signal,
  })
// A request that has to arrive: the end of a job, and the files it left. Over a line that drops requests (a tunnel, a
// gateway in front of the site, the site restarting) one sent once and lost left a job that had ended to wait out its
// lease and end as NODE_FAIL. It is sent again, `tries` times in all with 1, 2, 4 … 30 seconds between, when the
// connection fails, no answer comes within `ms`, or what answers is not the site's word on the job (429, and 502 and
// above: a gateway's, or the site as it starts). Any other answer is the site's and is final, its own 500 too; null
// when none came. Only for what the site takes twice as once (a file put again, a job ended again).
async function insist(path: string, auth: string, o: Sent, tries: number, ms: number) {
  for (let n = 1; ; n++) {
    const res = await call(path, auth, { ...o, signal: AbortSignal.timeout(ms) }).catch(() => null)
    if (res && res.status !== 429 && res.status <= 500) return res
    await res?.body?.cancel().catch(() => {})
    if (n >= tries) return null
    await sleep(Math.min(1000 * 2 ** (n - 1), 30_000))
  }
}
// The end of a job, said until the site has it: eight times at most, over a minute and a half of waiting, which the
// job's lease outlasts while its heartbeat gets through. Saying it again is safe: the site ends a job once, and the
// job's token stops working as it ends, so an end the site took and whose answer was lost is answered 409 the next
// time, as is the end of a job the site cancelled or counted lost meanwhile. Either way nothing is left to say.
// Every end says halted, false unless the runner stopped the job as it shut down: by it the site knows that this runner
// says what it knows beside the end (fault, halted, a reading's cause and demo), and reads no words of its summary
// (src/jobs.ts endJob).
async function finish(id: number, auth: string, said: { exit_code: number; timed_out: boolean; summary: string } & Record<string, unknown>) {
  const res = await insist(`/api/runner/jobs/${id}/finish`, auth, { json: { halted: false, ...said } }, 8, 30_000)
  if (!res) console.error(`job ${id}: its end did not reach the site, which counts it lost once its lease runs out`)
  else if (res.status === 409) console.log(`job ${id}: the site no longer has it running: it took an earlier report of its end, cancelled it, or counted it lost`)
  else if (!res.ok) console.error(`job ${id}: the site refused its end (${res.status})`)
}

const info = { os: platform(), cpus: cpuCap || cpus().length, memory_gb: Math.round(totalmem() / 2 ** 30), gpus: gpuIds.length, sandbox, slots, ...(batchPlaces != null ? { batch: batchPlaces } : {}), ...(checkPlaces != null ? { checks: checkPlaces } : {}), ...(readingPlaces != null ? { readings: readingPlaces } : {}), tables, ...(sandbox === 'docker' || (k8s && k8sIsolated) ? { isolated: true } : {}), review: reviewing, words: reviewing, escalate: reviewing, args: true, ...(reviewing && maintainAgent ? { agent: maintainAgent } : {}) } // words: it asks a reading the site words itself (maintain.text); args: it gives a script what followed it on sbatch's line and a check its --plan, which a runner that does not say so is never leased (src/jobs.ts leaseJob)
// The site may be starting too (a machine's stack starts both at once), or its line may be full: it is asked again when
// no answer comes, and when what answers is not the site's word (429, 500 and above, or a body that is no JSON: a
// gateway's page. fed-centre, 11-15: three runners read an HTML error page as the site's answer, crashed on it, and
// stayed down nine minutes). Thirty times in all, 1, 2, 3 … 10 seconds apart, about four minutes; then it says so and
// exits. What the site itself refuses (401, 403, 404 in its JSON) is final at once, as before.
let joined: Response | undefined, answer: unknown
for (let tries = 1; ; tries++) {
  joined = await call('/api/runners/register', `Runner ${token}`, { json: { name: arg('name', hostname()), info } }).catch(() => undefined)
  if (joined && joined.status !== 429 && joined.status < 500) answer = await joined.json().catch(() => undefined)
  else await joined?.body?.cancel().catch(() => {})
  if (answer) break
  if (tries === 30) {
    console.error(`${server} gave no answer of the site's to this runner, 30 times over four minutes (the last: ${joined ? `${joined.status}, not its JSON` : 'no connection'}). Is the site up, and is this its address?`)
    process.exit(1)
  }
  await sleep(Math.min(tries, 10) * 1000)
}
const me = answer as { id: number; name: string; owner: string; projects: string[]; message?: string }
if (!joined!.ok) {
  console.error(`The site refused this runner: ${me.message}`)
  process.exit(1)
}
console.log(`${me.name} is connected to ${server} for ${me.owner}, serving ${me.projects.join(', ') || 'no projects yet (add them under Settings → Runners)'}; ${slots} job${slots === 1 ? '' : 's'}${batchPlaces != null || checkPlaces != null ? ` (at most ${[batchPlaces != null ? `${batchPlaces} batch` : '', checkPlaces != null ? `${checkPlaces} checks` : ''].filter(Boolean).join(' and ')})` : ''} and ${tables} table${tables === 1 ? '' : 's'} at a time.`)
if (cacheBytes) console.log(`Batch jobs' files are kept in ${cacheDir}, up to ${(cacheBytes / 2 ** 30).toFixed(1)} GB.`)
if (buildCacheBytes) console.log(`Lean builds are kept in ${buildCacheDir}, up to ${(buildCacheBytes / 2 ** 30).toFixed(1)} GB.`)
if (sourceGit) console.log(`Batch jobs' files come from mirrors of their repositories in ${gitDir}.`)
// Job numbers start at 1 on every site, so a container's name carries which site and runner it is for. A container
// that a run of this runner killed outright left behind runs on past its time limit and holds its GPUs: it goes before
// any GPU is handed out.
const containers = `scienceslack-${createHash('sha1').update(`${server}\n${me.id}`).digest('hex').slice(0, 8)}-job-`
if (sandbox === 'docker') {
  const left = (spawnSync('docker', ['ps', '-aq', '--filter', `name=${containers}`], { encoding: 'utf8', timeout: 30_000 }).stdout ?? '').split('\n').filter(Boolean)
  if (left.length) {
    spawnSync('docker', ['rm', '-f', ...left], { stdio: 'ignore', timeout: 120_000 })
    console.log(`Removed ${left.length} container${left.length === 1 ? '' : 's'} an earlier run left.`)
  }
}
// a pod an earlier run of this runner left (killed outright) goes too, with its folder's files
if (k8s) {
  const gone = spawnSync('kubectl', ['-n', k8sNamespace, 'delete', 'pods', '-l', `shuimu-runner=${containers.slice(13, 21)}`, '--wait=false'], { encoding: 'utf8', timeout: 120_000 })
  const n = (gone.stdout ?? '').split('\n').filter(l => / deleted/.test(l)).length
  if (n) console.log(`Removed ${n} pod${n === 1 ? '' : 's'} an earlier run left.`)
}
const quit = new AbortController()
const stops = new Set<() => void>() // how to stop each job that runs
process.on('SIGTERM', shutdown).on('SIGINT', shutdown)
function shutdown() {
  if (quit.signal.aborted) process.exit(1)
  console.log('Stopping: the jobs running here end now.')
  quit.abort()
  for (const stop of stops) stop()
}

// Files under a directory, with what tells a changed one from an unchanged one. A file the job removes while this reads
// is left out: the error took the whole runner down with every job on it (tcsx-g3, 11-11: a3 at 13:55 and c3 at 16:41,
// under jobs that wrote and removed tens of thousands of files).
function snapshot(dir: string) {
  const seen = new Map<string, string>()
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue
    const full = join(e.parentPath, e.name)
    const s = lstatSync(full, { throwIfNoEntry: false })
    if (s) seen.set(relative(dir, full), `${s.size}:${s.mtimeMs}`)
  }
  return seen
}

// The file a job's --output names, which the runner writes itself, outside any sandbox: inside the job's folder, under
// its submit directory, reached through real folders only. Null for one that leaves it (`..`, from a site that is old or
// hostile: -J .. with --output=%x/%x/x was ../../x), goes through a symbolic link the commit holds, or lands on a folder
// (--output=. ended the whole runner on EISDIR).
function outputFile(work: string, cwd: string, output: string) {
  const base = resolve(work), dir = resolve(base, cwd), file = resolve(dir, output)
  if ((dir !== base && !dir.startsWith(base + sep)) || !file.startsWith(dir + sep)) return null
  for (let p = file; p !== base; p = dirname(p)) {
    const s = lstatSync(p, { throwIfNoEntry: false })
    if (s && !(p === file ? s.isFile() : s.isDirectory())) return null
  }
  return file
}

// A command that ends, as its exit code (-1 where it could not run), for what only its code says: the seed of a build
// cache, which copies a great deal and prints nothing worth reading.
const run = (cmd: string, args: string[]) => new Promise<number>(done => {
  const c = spawn(cmd, args, { stdio: 'ignore' })
  c.on('error', () => done(-1))
  c.on('close', code => done(code ?? -1))
})

// The commit's Lean build of a repository, kept between jobs (--build-cache), one folder for each branch. Under
// <build-cache>/<repository and image>/: `main`, the default branch's, seeded from the image's approved .lake/build
// the first time and again when the image changes; `b-<branch>`, a branch's; `w-<job>`, the folder a job builds in.
// A job's folder is a copy of its branch's, or of main's where its branch has none yet, made with a reflink where the
// filesystem has them (XFS, Btrfs: the runners' /data, 12-08: 2.5 s and 59 MB for Yang–Mills' 19.7 GB build), so every
// job of the repository builds at once, each in its own folder, and starts from what main last built here, not from
// the image. When it ends, its folder becomes its branch's: on main only when it passed, on a branch when the build ran
// to its verdict (exit 0 or 1), what it compiled being good for the next push either way.
// Why a folder for each branch and not one for the repository: the commit's Lean runs as it compiles (`#eval` and
// the like) and can write into the folder it builds in, so a shared one would hand what one author's commit planted
// to everyone else's build. Here a branch's folder is written only by that branch's commits, and main's only by main's,
// which were merged. Nothing the approved side reads comes from here either way: only step 2 of build.py builds in
// it, and step 1 (approved, as root) stays in the image's own build (scripts/lean-ci/README.md).
// What Lake writes is nobody's, as the image made it, so every copy, seed and removal is done as root in a container
// of the job's image; what the runner keeps of a folder sits beside it: <folder>.image (the image it came from),
// <folder>.since (from when its files are its own, below), <folder>.at (when the job that made it started).
// release: with the job's exit code, or null where it did not end by itself (its time limit, the runner stopping)
type BuildCache = { dir: string; release: (code: number | null) => Promise<void>; tarball?: string | null }
// Lake writes a <module>.setup.json before it compiles a module (the path of every module it imports: 1 to 10 MB) and
// never reads it again once that module's lean has started; the images' build.sh delete them (35 GB of Poincaré's 51
// GB build). The checks kept them: 12-09 they were 32 of the 34 GB of a Poincaré build folder here, and three quarters
// of what Yang–Mills' checks wrote into their containers, twenty-odd such jobs at once on each 1 TB runner. So no folder
// of the store holds one (seeded, kept, and swept once as the runner starts: sweepStores), and a Lean check's container
// is swept of those its job wrote, once a minute, each five minutes after it was written (sweep, in execute).
const SETUP_JSON = (dir: string, only = '') => `find ${dir} -type f -name '*.setup.json' ${only} -delete`
const sweep = (since: number) =>
  `${SETUP_JSON('/cache', '-mmin +5')} 2>/dev/null; ${SETUP_JSON('/opt /tmp', `-path '*/.lake/build/*' -newermt @${since} -mmin +5`)} 2>/dev/null; true`
const buildInUse = new Set<string>() // the job folders jobs are building in
const storeLocks = new Map<string, Promise<unknown>>()
// one thing at a time in a repository's store (a seed, a copy, a swap, a removal), each over in seconds but the seed
function inStore<T>(store: string, f: () => Promise<T>): Promise<T> {
  const next = (storeLocks.get(store) ?? Promise.resolve()).then(f, f)
  storeLocks.set(store, next.catch(() => {}))
  return next
}
const kept = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').trim() : '')
const asRoot = (image: string, store: string, script: string) => run('docker', ['run', '--rm', '--network', 'none', '-v', `${store}:/store`, image, 'bash', '-c', script])
// a folder of the store, and what is kept beside it, removed
async function dropFolder(store: string, name: string) {
  const path = join(store, name)
  if (existsSync(path)) {
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      await asRoot(kept(join(store, 'image')) || 'debian:stable-slim', store, `rm -rf "/store/${name}"`)
      rmSync(path, { recursive: true, force: true })
    }
  }
  for (const side of ['image', 'since', 'at']) rmSync(`${path}.${side}`, { force: true })
}
async function buildCacheFor(job: Job): Promise<BuildCache | null> {
  const image = job.image
  // a check's only: it runs the approved checks' code, where a batch job runs its author's own, main's folder included
  if (!buildCacheBytes || sandbox !== 'docker' || !image || !job.branch || job.kind !== 'check') return null
  const store = join(buildCacheDir, createHash('sha256').update(`${image}\n${job.repo}`).digest('hex').slice(0, 16))
  const onMain = job.branch === (job.default_branch || 'main')
  const mine = onMain ? 'main' : `b-${createHash('sha256').update(job.branch).digest('hex').slice(0, 16)}`
  const work = `w-${job.id}`
  const at = Date.now()
  // in use from before it is made: a trim that comes meanwhile (another job ending) leaves it be
  buildInUse.add(join(store, work))
  try {
    const id = (await said1('docker', ['image', 'inspect', '--format', '{{.Id}}', image])).trim()
    if (!id) return buildInUse.delete(join(store, work)), null // no such image here: the job says so itself, as it always did
    // an image that has no /opt/proof/.lake/build is asked once, and what it answered is kept beside the store
    if (kept(`${store}.none`) === id) return buildInUse.delete(join(store, work)), null
    const since = await inStore(store, async () => {
      mkdirSync(store, { recursive: true, mode: 0o755 })
      writeFileSync(join(store, 'image'), image)
      const main = join(store, 'main')
      if (kept(`${main}.image`) !== id) {
        await dropFolder(store, 'main')
        // past the store's room Lake writes nothing there and the seed fails, so the job runs as it did before
        const seed = await asRoot(image, store, `test -d /opt/proof/.lake/build || exit 3; mkdir /store/main && cp -a /opt/proof/.lake/build/. /store/main && ${SETUP_JSON('/store/main')} && chown -R 65534:65534 /store/main && chmod 755 /store/main`)
        if (seed !== 0) {
          await dropFolder(store, 'main')
          if (seed === 3) writeFileSync(`${store}.none`, id)
          else console.error(`job ${job.id}: the image's .lake/build did not go into ${main} (exit ${seed}): this job builds as it did before`)
          return null
        }
        writeFileSync(`${main}.image`, id)
        writeFileSync(`${main}.at`, '0')
        console.log(`job ${job.id}: build cache for ${job.repo} seeded from ${image}`)
      }
      const from = !onMain && kept(join(store, `${mine}.image`)) === id ? mine : 'main'
      await dropFolder(store, work)
      const copied = await asRoot(image, store, `cp -a --reflink=auto /store/${from} /store/${work}`)
      if (copied !== 0) {
        await dropFolder(store, work)
        console.error(`job ${job.id}: ${join(store, from)} could not be copied (exit ${copied}): this job builds as it did before`)
        return null
      }
      const now = new Date()
      utimesSync(join(store, from === 'main' ? 'main.image' : `${from}.image`), now, now) // used: the trim keeps it longer
      // a branch's files are its own from when it left main: what was compiled after that (the trim counts it so)
      return from === 'main' ? Math.floor(at / 1000) : Number(kept(join(store, `${from}.since`))) || Math.floor(at / 1000)
    })
    if (since == null) return buildInUse.delete(join(store, work)), null
    return {
      dir: join(store, work),
      release: async code => {
        buildInUse.delete(join(store, work))
        const ok = code === 0 || (!onMain && code === 1)
        await inStore(store, async () => {
          // a job that began before the one whose folder is there now leaves it be (an older commit of main ending last)
          const why = !ok ? (onMain ? 'it did not pass' : 'it did not run to a verdict') : Number(kept(join(store, `${mine}.at`)) || 0) > at ? 'a job that began later left one already' : kept(join(store, 'main.image')) !== id ? 'main was made again meanwhile' : ''
          if (why) {
            await dropFolder(store, work)
            return console.log(`job ${job.id}: its build is not kept for ${job.repo} ${job.branch}: ${why}`)
          }
          // what the job's last minutes left of Lake's setup.json files (the sweep takes only older ones) goes first
          await asRoot(image, store, SETUP_JSON(`/store/${work}`))
          await dropFolder(store, `${mine}.old`)
          if (existsSync(join(store, mine))) renameSync(join(store, mine), join(store, `${mine}.old`))
          renameSync(join(store, work), join(store, mine))
          for (const side of ['image', 'since', 'at']) rmSync(join(store, `${work}.${side}`), { force: true })
          writeFileSync(join(store, `${mine}.image`), id)
          writeFileSync(join(store, `${mine}.since`), String(since))
          writeFileSync(join(store, `${mine}.at`), String(at))
          await dropFolder(store, `${mine}.old`)
          console.log(`job ${job.id}: its build is kept for ${job.repo} ${job.branch}`)
        })
        await trimBuildCache().catch(e => console.error(`the build cache was not trimmed: ${(e as Error).message}`))
      },
    }
  } catch (e) {
    console.error(`job ${job.id}: no build cache for ${image}: ${(e as Error).message}`)
    buildInUse.delete(join(store, work))
    await inStore(store, () => dropFolder(store, work)).catch(() => {})
    return null
  }
}

// What the store keeps, kept within --build-cache. A folder no job used for a day goes (a branch's pushes come within
// hours of each other), and a job folder no job is building in (a runner stopped mid-job left it). Then, past the
// size, the least recently used branches go, and only then the least recently used repositories' main. A folder
// copied by reflink shares its blocks with what it was copied from, and `du` would count them once for each copy
// (eighty branches of Yang–Mills, 1.6 TB): main's folder counts whole, a branch's only the files compiled after it
// left main (newer than its .since), which it alone holds.
const BUILD_IDLE_MS = 24 * 3600_000
async function trimBuildCache() {
  if (!existsSync(buildCacheDir)) return
  const folders: { store: string; name: string; used: number; bytes: number; main: boolean }[] = []
  for (const s of readdirSync(buildCacheDir)) {
    const store = join(buildCacheDir, s)
    if (!statSync(store, { throwIfNoEntry: false })?.isDirectory()) continue
    for (const name of readdirSync(store)) {
      const path = join(store, name)
      if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) continue
      if (name.startsWith('w-') || name.endsWith('.old')) {
        // asked again inside the store's turn: a job may have taken it while this one waited for it
        await inStore(store, async () => { if (!buildInUse.has(path)) await dropFolder(store, name) })
        continue
      }
      const used = statSync(`${path}.image`, { throwIfNoEntry: false })?.mtimeMs ?? 0
      if (Date.now() - used > BUILD_IDLE_MS) {
        await inStore(store, () => dropFolder(store, name))
        console.log(`build cache: removed ${path}, unused for a day`)
        continue
      }
      const main = name === 'main'
      const bytes = main ? await written(path) : await ownBytes(path, Number(kept(`${path}.since`)) || 0)
      folders.push({ store, name, used, bytes, main })
    }
  }
  let total = folders.reduce((n, f) => n + f.bytes, 0)
  for (const f of folders.sort((a, b) => Number(a.main) - Number(b.main) || a.used - b.used)) {
    if (total <= buildCacheBytes) break
    await inStore(f.store, () => dropFolder(f.store, f.name))
    total -= f.bytes
    console.log(`build cache: removed ${join(f.store, f.name)}, unused since ${new Date(f.used).toISOString().slice(0, 16).replace('T', ' ')} (${(f.bytes / 2 ** 30).toFixed(1)} GB its own); ${(total / 2 ** 30).toFixed(1)} GB kept, of ${(buildCacheBytes / 2 ** 30).toFixed(1)} GB`)
  }
}
// the bytes of a branch's folder compiled after it left main (since: seconds), the ones no other folder shares
async function ownBytes(path: string, since: number) {
  const sizes = await said1('find', [path, '-type', 'f', '-newermt', `@${since}`, '-printf', '%s\n'])
  return sizes.split('\n').reduce((n, l) => n + (Number(l) || 0), 0)
}
// Lake's setup.json files out of every folder the store keeps, once as the runner starts (SETUP_JSON, above): what a
// runner from before 12-09 kept holds them. Each store in its turn, before any job of it copies a folder. First the
// trim, which takes the folders of jobs no job of this run builds in: a runner that stops does not wait for its jobs'
// folders to go (release is not awaited), and the trim that would take them came only when a job of the next run
// ended. 12-09 the deploy that brought this left 14 to 28 such folders on each runner, 230 GB on one.
async function sweepStores() {
  if (!existsSync(buildCacheDir)) return
  await trimBuildCache().catch(e => console.error(`the build cache was not trimmed: ${(e as Error).message}`))
  let swept = 0
  for (const s of readdirSync(buildCacheDir)) {
    const store = join(buildCacheDir, s)
    if (!statSync(store, { throwIfNoEntry: false })?.isDirectory() || !existsSync(join(store, 'image'))) continue
    const code = await inStore(store, () => asRoot(kept(join(store, 'image')) || 'debian:stable-slim', store, `${SETUP_JSON('/store', "-not -path '/store/w-*'")} 2>/dev/null; true`))
    if (code === 0) swept++
  }
  if (swept) console.log(`build cache: Lake's setup.json files removed from ${swept} store${swept === 1 ? '' : 's'}`)
}

// What jobs write to this machine's disks, for --min-free. Each job that runs is expected to write as much as the most
// a job of its repository, image and kind wrote here in its last ten (expected), kept between runs of the runner in
// written.json: a runner that starts again takes a full set of places at once, and that is when it must already know.
// One of a kind never seen is expected to write 20 GB, or --disk where that is less: --disk is a bound for the worst
// job, and taken as everyone's share it would let a runner that starts afresh take a few jobs where it could take
// twenty. What it has written so far is measured as it runs (with --disk's measure, in execute).
const writtenFile = join(process.env.SHUIMU_RUN_DIR || tmpdir(), process.env.SHUIMU_RUN_DIR ? 'written.json' : `scienceslack-written-${process.getuid?.() ?? 'user'}.json`)
const history: Record<string, number[]> = (() => { try { return JSON.parse(readFileSync(writtenFile, 'utf8')) } catch { return {} } })()
const unknownShare = Math.min(diskBytes || Infinity, 20 * 2 ** 30)
const kindOf = (job: Job) => `${job.repo}\n${job.image}\n${job.kind}`
const expected = (key: string) => (history[key]?.length ? Math.max(...history[key]) : unknownShare)
function wrote(key: string, bytes: number) {
  history[key] = [...(history[key] ?? []), bytes].slice(-10)
  try {
    mkdirSync(dirname(writtenFile), { recursive: true })
    writeFileSync(writtenFile, JSON.stringify(history))
  } catch {}
}
const writing = new Set<{ expect: number; wrote: number }>() // the jobs running here, each as it stands
// the disks jobs write to: the temporary folder (their files), the build cache, and Docker's (their containers' own
// layers; with Docker 29's containerd store, /var/lib/containerd, which its data-root does not move), each where it is
// there. Where containerd's root is set elsewhere there is no /var/lib/containerd, and its parent's disk is not one
// jobs write to: taken for it, bj-expand-1 and -2 (containerd in /data/containerd) went by their 197 GB system disk and
// ran five jobs of 34 with 680 GB free on /data (12-09).
// with --sandbox k8s, the shared volume its jobs' folders and kept builds are on (the pods' own disks are the cluster's)
const disks = [tmpdir(), ...(k8s ? [k8sStage] : buildCacheBytes ? [buildCacheDir] : []), ...(sandbox === 'docker' ? [
  (spawnSync('docker', ['info', '--format', '{{.DockerRootDir}}'], { encoding: 'utf8', timeout: 10_000 }).stdout ?? '').trim(), '/var/lib/containerd'].filter(p => p && existsSync(p)) : [])]
// the least room free on them, in bytes (Infinity where none can be asked)
function free() {
  let least = Infinity
  for (let p of disks) {
    while (!existsSync(p) && dirname(p) !== p) p = dirname(p) // the build cache and the temporary folder before their first job
    try { const s = statfsSync(p); least = Math.min(least, s.bavail * s.bsize) } catch {}
  }
  return least
}
// Whether one more job fits: what is free, less what the running ones are still to write, less the share of the
// largest kind known here (the lease does not say which job comes), leaves --min-free.
function roomy() {
  if (!minFree) return { ok: true, free: 0, owed: 0 }
  const owed = [...writing].reduce((n, w) => n + Math.max(0, w.expect - w.wrote), 0)
  const share = Math.max(0, ...Object.keys(history).map(expected)) || unknownShare
  const left = free()
  return { ok: left - owed - share >= minFree, free: left, owed }
}
// How full the fullest of them is, in percent, as df counts it (what root alone may use left out): sent with each
// lease, for the people on duty, whom the site tells past 90% (src/duty-state.ts). null where none can be asked.
function fullest() {
  let most: number | null = null
  for (let p of disks) {
    while (!existsSync(p) && dirname(p) !== p) p = dirname(p)
    try { const s = statfsSync(p), used = s.blocks - s.bfree; if (used + s.bavail > 0) most = Math.max(most ?? 0, Math.ceil((100 * used) / (used + s.bavail))) } catch {}
  }
  return most
}

// Old versions of images. A problem whose rules move to a new image (shuimu-bsd-lean:9cb92e9a after :pre1208) leaves the
// old one on every machine that ran it, 15 to 65 GB each, and nothing took them away: 12-09 they had filled the check
// machines' disks, with the jobs' own files. Here a version goes once a newer version of the same repository (created
// later) has run a job on this machine and none has run on it for --keep-images (3 days): an image loaded ahead of the
// rules that will name it is not touched, nor is one whose newer version has not run here, nor one no other version
// replaces. When it ran last, and when the runner first saw it, is kept in images.json beside written.json; one it has
// never seen counts from now, so a runner started afresh takes nothing away for three days. Build-cache stores seeded
// from it go first (their files are root's: removing them needs the image), unless a job is building in one; and
// Docker removes no image a container still runs on. Looked at as the runner starts and every six hours.
const imagesFile = join(process.env.SHUIMU_RUN_DIR || tmpdir(), process.env.SHUIMU_RUN_DIR ? 'images.json' : `scienceslack-images-${process.getuid?.() ?? 'user'}.json`)
const images: { ran: Record<string, number>; seen: Record<string, number> } = (() => { try { return { ran: {}, seen: {}, ...JSON.parse(readFileSync(imagesFile, 'utf8')) } } catch { return { ran: {}, seen: {} } } })()
function keepImages() {
  try {
    mkdirSync(dirname(imagesFile), { recursive: true })
    writeFileSync(imagesFile, JSON.stringify(images))
  } catch {}
}
const ranOn = (image: string) => { images.ran[image] = Date.now(); keepImages() }
const docker = (args: string[]) => new Promise<{ code: number; out: string }>(done => {
  const c = spawn('docker', args, { stdio: ['ignore', 'pipe', 'ignore'] })
  let out = ''
  c.stdout.on('data', d => { out += d })
  c.on('error', () => done({ code: -1, out }))
  c.on('close', code => done({ code: code ?? -1, out }))
})
async function pruneImages() {
  const listed = await docker(['image', 'ls', '--format', '{{.Repository}}\t{{.Tag}}\t{{.CreatedAt}}'])
  if (listed.code !== 0) return
  const now = Date.now()
  // CreatedAt as Docker writes it, 2026-12-08 12:55:53 +0800 CST: a version whose time does not read is never taken
  const list = listed.out.split('\n').map(l => l.split('\t')).filter(([repo, tag, at]) => repo && tag && at && repo !== '<none>' && tag !== '<none>')
    .map(([repo, tag, at]) => ({ repo, name: `${repo}:${tag}`, created: Date.parse(at.replace(/ [A-Z]+$/, '').replace(' ', 'T').replace(/ ([+-]\d\d)(\d\d)$/, '$1:$2')) }))
  for (const n of Object.keys(images.seen)) if (!list.some(i => i.name === n)) { delete images.seen[n]; delete images.ran[n] }
  for (const i of list) images.seen[i.name] ??= now
  const old = list.filter(x => !Number.isNaN(x.created) && now - Math.max(images.ran[x.name] ?? 0, images.seen[x.name]) > keepImagesMs
    && list.some(y => y.repo === x.repo && y.created > x.created && images.ran[y.name]))
  const removed: string[] = []
  for (const x of old) {
    if (!(await dropStoresOf(x.name))) continue
    if ((await docker(['image', 'rm', x.name])).code !== 0) continue
    delete images.seen[x.name]
    delete images.ran[x.name]
    removed.push(x.name)
  }
  keepImages()
  if (removed.length) console.log(`images: removed ${removed.join(', ')}: a newer version of each has run here, and none has run on them for ${keepImagesMs / 86_400_000} days (--keep-images)`)
}
// the build-cache stores seeded from an image, removed; false where a job is building in one
async function dropStoresOf(image: string) {
  if (!existsSync(buildCacheDir)) return true
  for (const s of readdirSync(buildCacheDir)) {
    const store = join(buildCacheDir, s)
    if (kept(join(store, 'image')) !== image) continue
    const done = await inStore(store, async () => {
      if ([...buildInUse].some(p => p.startsWith(`${store}${sep}`))) return false
      try { rmSync(store, { recursive: true, force: true }) } catch {
        await asRoot(image, store, 'find /store -mindepth 1 -delete')
        rmSync(store, { recursive: true, force: true })
      }
      return true
    })
    if (!done) return false
  }
  return true
}

// --sandbox k8s. A job is a pod, made for it alone and removed as it ends: what a container here would be, with the same
// limits (its CPUs and memory as requests and limits both, the capabilities, no gaining more) and the job's folder alone
// mounted at /work, a folder of its own on the volume this machine shares with the cluster, so no pod sees another's
// files. The pod is what the runner's child process was: what it prints comes through `kubectl logs -f`, taken up again
// from its last line's time when the API server cuts a follow off (hours of a Lean build outlast one connection), and
// its end is its container's exit code. What keeps it from starting (no room in the namespace's quota, no node, an image
// that cannot be pulled) is said on its standard error without the mark, as Docker's own failures are; a pod that goes
// with its node (a spot instance reclaimed) or that its node evicts is lost, and the site runs the job again.
type Child = { stdout: NodeJS.ReadableStream; stderr: NodeJS.ReadableStream; stdin: NodeJS.WritableStream; pid?: number; on(event: 'close', f: (code: number | null) => void): unknown }
type PodChild = Child & { stop: () => void; lost: string; started: Promise<void> }
const kubectl = (args: string[], input = '') => new Promise<{ code: number; out: string; err: string }>(done => {
  const c = spawn('kubectl', ['-n', k8sNamespace, ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
  let out = '', err = ''
  c.stdout.on('data', d => { out += d })
  c.stderr.on('data', d => { err += d })
  c.on('error', e => done({ code: -1, out, err: e.message }))
  c.on('close', code => done({ code: code ?? -1, out, err }))
  c.stdin.on('error', () => {})
  c.stdin.end(input)
})
const lastLine = (s: string) => s.trim().split('\n').pop() ?? ''
// the image a pod pulls: the job's, through --k8s-registry
const podImage = (image: string) => (k8sRegistry ? `${k8sRegistry}/${image || 'debian:stable-slim'}` : image || 'debian:stable-slim')
// shuimu-isolated: the namespace's NetworkPolicy lets such a pod reach nothing and be reached by nothing (a check needs no
// network: its image is pulled and its volume mounted by the node, not by the pod). Every pod of this runner is one; a
// build spread over several pods (DistriLake), whose pods talk to each other, will not be.
// isolated: every pod but a check of the project's own where DistriLake may need its pods to meet (--k8s-dlake): the
// runner may not relabel a pod it made, and isolation is for a stranger's code (a trial, a look's commands)
const dlakeable = (job: Job) => !!k8sDlake && job.kind === 'check' && job.name !== 'ci/trial'
const podLabels = (job: Job) => ({ app: 'shuimu-runner', 'shuimu-runner': containers.slice(13, 21), 'shuimu-job': String(job.id), 'shuimu-isolated': dlakeable(job) ? 'false' : 'true' })
const DLAKE_LAKE = `#!/bin/bash
# Put in place of the toolchain's lake by Shuimu's runner (runner.ts --k8s-dlake). A job's plain \`lake build\` that has
# much to compile is compiled first by DistriLake across pods the runner starts for it; then Lake builds as it always
# does, and what the check reads is Lake's own. Anything else, and DistriLake's own calls, go straight to Lake.
real="\${BASH_SOURCE[0]}.real"
conf_file="\${SHUIMU_DLAKE_CONF:-/etc/shuimu-dlake.conf}"
if [ "$#" != 1 ] || [ "$1" != build ] || [ -n "\${SHUIMU_DLAKE_INNER:-}" ] || [ ! -r "$conf_file" ]; then exec "$real" "$@"; fi
. "$conf_file"
export SHUIMU_DLAKE_INNER=1
n=$(( $(cat /tmp/.shuimu-dlake-n 2>/dev/null || echo 0) + 1 )); echo "$n" > /tmp/.shuimu-dlake-n 2>/dev/null
say() { echo "[distrilake] $*" >&2; echo "[distrilake] $*" >> "$RDV/said" 2>/dev/null; }
lean="$(dirname "$real")/lean" dag="$PWD/.lake/build/shuimu.dlake" cfg="/tmp/.shuimu-dlake-$ID-$n.toml" err="/tmp/.shuimu-dlake-$ID-$n.err"
trace="/tmp/.shuimu-dlake-$ID-$n.dtrace" events="/tmp/.shuimu-dlake-$ID-$n.events" mark="/tmp/.shuimu-dlake-$ID-$n.began"
conf() { printf 'id = %s\\nn = %s\\nworker_addr = [%s]\\nlean_project = "%s"\\nlean_dag = "%s"\\nlean = "%s"\\nsecret_key = "%s"\\nsave_trace = "%s"\\n' "$ID" "$SLOTS" "$1" "$PWD" "$dag" "$lean" "$SECRET" "$trace" > "$cfg"; }
# DistriLake's build, given up when its pods have not met in MEET seconds (its events begin once they have: a pod
# that cannot reach the others would wait for them for ever)
dbuild() {
  "$SHUIMU_DLAKE" build "$cfg" > "$1" 2>&1 & p=$! t=0
  while kill -0 "$p" 2>/dev/null; do
    if [ ! -s "$events" ] && [ "$t" -ge "\${MEET:-180}" ]; then kill "$p" 2>/dev/null; echo "the pods did not meet in \${MEET:-180} s" >> "$1"; fi
    sleep 2; t=$((t + 2))
  done
  wait "$p"
}
if [ "$ID" != 1 ]; then
  # a peer: it joins the build the job's own pod shares (the same plain \`lake build\`, counted), and ends there
  [ "$(cat "$RDV/n" 2>/dev/null)" = "$n" ] || exec "$real" "$@"
  echo "$POD_IP" > "$RDV/.addr-$ID" && mv "$RDV/.addr-$ID" "$RDV/addr-$ID"
  for _ in $(seq 1 $((WAIT + 300))); do [ -f "$RDV/go" ] && break; sleep 1; done
  # the build is DistriLake's across the pods that came (ids), numbered in that order
  me=$(grep -nx "$ID" "$RDV/ids" 2>/dev/null | cut -d: -f1)
  if [ "$(cat "$RDV/go" 2>/dev/null)" = go ] && [ -n "$me" ]; then
    mkdir -p "$PWD/.lake/build" && cp "$RDV/project.dlake" "$dag"
    peer=$ID ID=$me; conf "$(cat "$RDV/peers")"
    s=$(date +%s); dbuild "$RDV/build-$peer.log"; rc=$?
    say "peer $peer: exit $rc after $(( $(date +%s) - s )) s"
  fi
  exit 99
fi
# Lake's build, and the job's verdict. When Lake fails after DistriLake built (mark: from when it began), what DistriLake
# wrote may be what failed it, not the job's code (12-18, job 96658: Lake found a module DistriLake installed current, and
# its IR named a declaration no module had): Lake builds again without anything written under a build folder since
# DistriLake began, and that build is the verdict. A job whose code is wrong fails twice, the second time from where
# DistriLake began.
plain() {
  "$real" build; rc=$?
  if [ "$rc" != 0 ] && [ -e "$mark" ]; then
    # -L: a kept build is a link to it (a check's BUILD_CACHE, at /cache), and so are the image's packages (read only)
    find -L "$PWD/.lake" -path '*/build/*' -type f -newer "$mark" ! -name shuimu.dlake 2>/dev/null > "$err.gone"
    gone=$(grep -c . "$err.gone"); tr '\\n' '\\0' < "$err.gone" | xargs -0 rm -f 2>/dev/null
    rm -f "$mark"
    say "Lake failed after DistriLake: it builds again without the $gone files written since DistriLake began"
    "$real" build; rc=$?
  fi
  if [ "$rc" = 0 ]; then # its build, recorded for the next job's DistriLake (adopt: Lake built it, so every module is current)
    { [ -s "$dag" ] || "$SHUIMU_DLAKE" profile "$PWD" --no-cost --out "$dag" --lean "$lean"; } > "$err" 2>&1 && conf '"127.0.0.1:8765"' && "$SHUIMU_DLAKE" adopt "$cfg" >> "$err" 2>&1 \\
      || say "its build is not recorded for next time: $(tail -1 "$err")"
  fi
  exit "$rc"
}
[ "$PODS" -ge 2 ] || plain
if [ ! -s "$dag" ] && [ -d "$PWD/.lake/build/lib" ]; then say "the kept build has no record yet: Lake builds it, and it is recorded for next time"; plain; fi
mkdir -p "$PWD/.lake/build"
s=$(date +%s)
{ [ -s "$dag" ] || "$SHUIMU_DLAKE" profile "$PWD" --no-cost --out "$dag" --lean "$lean"; } > "$err" 2>&1 && conf '"127.0.0.1:8765"' && plan=$("$SHUIMU_DLAKE" plan "$cfg" 2>>"$err") \\
  || { say "could not plan: $(tail -1 "$err")"; plain; }
m=$(echo "$plan" | sed -n 's/.*"missing":\\([0-9]*\\).*/\\1/p') all=$(echo "$plan" | sed -n 's/.*"modules":\\([0-9]*\\).*/\\1/p'); m=\${m:-0}
k=$(( (m + PER - 1) / PER )); [ "$k" -gt "$PODS" ] && k=$PODS
if [ "$m" = 0 ] || [ "$m" -lt "$MIN" ]; then say "\${m:-?} of \${all:-?} modules to compile (planned in $(( $(date +%s) - s )) s): Lake alone"; plain; fi
rm -f "$RDV"/addr-* "$RDV/go" "$RDV/peers" "$RDV/ids" "$RDV/started" "$RDV/built"
if [ "$k" -lt 2 ]; then # too few for a second pod: DistriLake on this one alone
  say "$m of $all modules to compile (planned in $(( $(date +%s) - s )) s): DistriLake on this pod, $SLOTS slots"
  conf '"127.0.0.1:8765"'; echo solo > "$RDV/go"
  : > "$mark"; s=$(date +%s); dbuild "$RDV/build-1.log"; rc=$?; : > "$RDV/built"
  say "DistriLake: exit $rc after $(( $(date +%s) - s )) s on 1 pod; Lake builds what it left"
  [ "$rc" = 0 ] || tail -5 "$RDV/build-1.log" | sed 's/^/[distrilake] /' | tee -a "$RDV/said" >&2
  plain
fi
cp "$dag" "$RDV/project.dlake" && echo "$n" > "$RDV/n" && echo "$POD_IP" > "$RDV/addr-1" && echo "$k" > "$RDV/.want" && mv "$RDV/.want" "$RDV/want"
say "$m of $all modules to compile (planned in $(( $(date +%s) - s )) s): asking for $k pods of $SLOTS slots"
s=$(date +%s)
# all it asked for, or all the runner could start (it writes how many to started), or after WAIT those that came
while :; do
  have=$(ls "$RDV" | grep -c '^addr-') got=$(cat "$RDV/started" 2>/dev/null)
  [ "$have" -ge "$k" ] && break
  [ -n "$got" ] && [ "$have" -ge "$got" ] && break
  [ $(( $(date +%s) - s )) -ge "$WAIT" ] && break
  sleep 2
done
ls "$RDV" | sed -n 's/^addr-//p' | sort -n | head -n "$k" > "$RDV/ids"
have=$(wc -l < "$RDV/ids")
if [ "$have" -lt 2 ]; then echo abort > "$RDV/go"; say "only $have of $k pods came in $(( $(date +%s) - s )) s: Lake alone"; plain; fi
[ "$have" -lt "$k" ] && say "$have of the $k pods asked for came"; k=$have
while read -r i; do printf '"%s:8765"\\n' "$(cat "$RDV/addr-$i")"; done < "$RDV/ids" | paste -sd, > "$RDV/peers"
conf "$(cat "$RDV/peers")"
echo go > "$RDV/go"
say "$k pods came in $(( $(date +%s) - s )) s; building"
: > "$mark"; s=$(date +%s); dbuild "$RDV/build-1.log"; rc=$?; : > "$RDV/built"
say "DistriLake: exit $rc after $(( $(date +%s) - s )) s across $k pods; Lake builds what it left"
[ "$rc" = 0 ] || tail -5 "$RDV/build-1.log" | sed 's/^/[distrilake] /' | tee -a "$RDV/said" >&2
plain
`
const DLAKE_BIN = '/opt/shuimu-dlake/distrilake', DLAKE_RDV = '/work/.dlake'
// as root, before the job: the toolchains' lake behind DLAKE_LAKE, and what it reads (an image with no elan keeps its lake)
const dlakeIn = (id: number, secret: string, tuned: { slots: number; per: number; pods: number }) =>
  `if [ -x ${DLAKE_BIN} ]; then for l in /opt/elan/toolchains/*/bin/lake /root/.elan/toolchains/*/bin/lake \${ELAN_HOME:+\$ELAN_HOME/toolchains/*/bin/lake}; do ` +
  `[ -f "$l" ] && [ ! -e "$l.real" ] && mv "$l" "$l.real" && echo ${Buffer.from(DLAKE_LAKE).toString('base64')} | base64 -d > "$l" && chmod 755 "$l"; done; ` +
  `printf 'ID=%s\\nPODS=%s\\nMIN=%s\\nPER=%s\\nSLOTS=%s\\nWAIT=%s\\nRDV=%s\\nSECRET=%s\\nSHUIMU_DLAKE=%s\\nPOD_IP=%s\\n' ${id} ${tuned.pods} ${dlakeMin} ${tuned.per} ${tuned.slots} ${dlakeWait} ${DLAKE_RDV} ${secret} ${DLAKE_BIN} "$POD_IP" > /etc/shuimu-dlake.conf; ` +
  `: > /tmp/.shuimu-dlake-n; chmod 666 /tmp/.shuimu-dlake-n; fi`
// --k8s-usage: what a pod used, as it ends: how long it ran, and its cgroup's cpu.stat (CPU time, and how often and how
// long the kernel held it back at its limit). T0 is set as the pod starts.
const usageTo = (file: string) => `{ printf 'wall_s %s\\n' $(( $(date +%s) - T0 )); cat "\${SHUIMU_CPU_STAT:-/sys/fs/cgroup/cpu.stat}"; } > ${file} 2>/dev/null`
function readUsage(file: string) {
  try {
    const kv = Object.fromEntries(readFileSync(file, 'utf8').split('\n').map(l => l.trim().split(/\s+/)).filter(p => p.length === 2 && /^\d+$/.test(p[1])).map(([k, v]) => [k, Number(v)]))
    if (!(kv.wall_s >= 0) || !(kv.usage_usec >= 0)) return null
    return { wall_s: kv.wall_s, cpu_s: Math.round(kv.usage_usec / 1e4) / 100, throttled_s: Math.round((kv.throttled_usec ?? 0) / 1e4) / 100, periods: kv.nr_periods ?? 0, throttled: kv.nr_throttled ?? 0 }
  } catch { return null }
}
// a line of JSON for each pod of a check that ended (--k8s-usage): the job's own pod and the peers that said, with how
// DistriLake built (what its first line and its end said)
function usageLine(job: Job, work: string, code: number, ms: number, tuned: { main: number; peer: number; slots: number; per: number; pods: number } | null, asked: number) {
  let said = ''
  try { said = readFileSync(join(work, '.dlake', 'said'), 'utf8') } catch {}
  const plan = /(\d+) of (\d+) modules to compile[^:]*: (DistriLake on this pod|asking for \d+ pods|Lake alone)/.exec(said)
  const came = /(\d+) pods came in (\d+) s/.exec(said), ran = /DistriLake: exit (\d+) after (\d+) s/.exec(said)
  const mode = !tuned ? null : plan ? (plan[3] === 'Lake alone' ? 'lake' : plan[3].startsWith('asking') ? (came && Number(came[1]) > 1 ? 'split' : 'solo') : 'solo') : /has no record yet/.test(said) ? 'record' : null
  let started = 1
  try { started = Number(readFileSync(join(work, '.dlake', 'started'), 'utf8')) || 1 } catch {}
  const base = { t: new Date().toISOString(), job: job.id, repo: job.repo, check: job.name, exit: code, job_s: Math.round(ms / 1000), ask: job.cpus, mem_mb: job.mem_mb, mode,
    ...(plan ? { todo: Number(plan[1]), all: Number(plan[2]) } : {}), ...(tuned ? { slots: tuned.slots, per: tuned.per, asked, started, came: came ? Number(came[1]) : 1, came_s: came ? Number(came[2]) : null, dlake_exit: ran ? Number(ran[1]) : null, dlake_s: ran ? Number(ran[2]) : null } : {}) }
  const lines: object[] = []
  const own = readUsage(join(work, '.usage-1'))
  if (own) lines.push({ ...base, role: 'main', most: tuned ? tuned.main : Number(podCpuLimit(job.cpus)), ...own })
  if (tuned) for (const f of (() => { try { return readdirSync(join(work, '.dlake')) } catch { return [] } })()) {
    const m = /^usage-(\d+)$/.exec(f), u = m && readUsage(join(work, '.dlake', f))
    if (u) lines.push({ ...base, role: 'peer', peer: Number(m![1]), most: tuned.peer, ...u })
  }
  if (lines.length) try { appendFileSync(k8sUsage, lines.map(l => JSON.stringify(l)).join('\n') + '\n') } catch (e) { console.log(`job ${job.id}: its pods' use was not written to ${k8sUsage}: ${(e as Error).message}`) }
}
// the binary, read only, and the pod's address, for a pod of a job that may use peers
function withDlake(pod: ReturnType<typeof podFor>) {
  const c = pod.spec.containers[0]
  c.volumeMounts.push({ name: 'work', mountPath: DLAKE_BIN, subPath: k8sDlake, readOnly: true })
  ;(c.env as object[]).push({ name: 'POD_IP', valueFrom: { fieldRef: { fieldPath: 'status.podIP' } } }, { name: 'SHUIMU_DLAKE_RDV', value: DLAKE_RDV })
  return pod
}
function podFor(job: Job, name: string, sub: string, cwd: string, env: Record<string, string>, command: string, tarball: string | null = null, local = false, most: number | null = null) {
  const ask = most == null ? job.cpus : Math.min(job.cpus, most)
  return {
    apiVersion: 'v1', kind: 'Pod',
    // the cluster's autoscaler does not move it: a job moved is a job started over
    metadata: { name, labels: podLabels(job), annotations: { 'goatscaler.kubernetes.io/safe-to-evict': 'false', 'goatscaler.io/safe-to-evict': 'false', 'shuimu/repo': job.repo } },
    spec: {
      restartPolicy: 'Never', automountServiceAccountToken: false, enableServiceLinks: false, terminationGracePeriodSeconds: 5,
      // the runner stops it at its time limit; this is for a runner that is gone by then
      activeDeadlineSeconds: job.time + 3600,
      ...(Object.keys(k8sNodes).length ? { nodeSelector: k8sNodes } : {}),
      securityContext: { seccompProfile: { type: 'RuntimeDefault' } },
      containers: [{
        // no core files: the nodes write them to the crashing process's folder, unlimited, and a build whose Lean aborts on
        // every module (stale IR: BSD, 12-20) filled the pod's disk with them, ~145 MB each, before Lake could end
        name: 'job', image: podImage(job.image), command: ['bash', '-c', `ulimit -c 0; ${command}`], workingDir: cwd,
        env: Object.entries({ ...env, SLURM_JOB_NODELIST: name }).map(([n, value]) => ({ name: n, value })),
        resources: {
          requests: { cpu: String(ask), memory: `${job.mem_mb}Mi`, 'ephemeral-storage': String(k8sDisk) },
          limits: { cpu: most == null ? podCpuLimit(job.cpus) : String(Math.max(ask, most)), memory: `${job.mem_mb}Mi`, 'ephemeral-storage': String(Math.max(k8sDisk, diskBytes || 2 * k8sDisk)) },
        },
        securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'], add: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'SETUID', 'SETGID', 'KILL'] } },
        // and the kept build its branch starts from, that one file, read only (podCacheFor)
        volumeMounts: [{ name: 'work', mountPath: '/work', subPath: sub }, ...(tarball ? [{ name: 'work', mountPath: '/cache.tar.zst', subPath: tarball, readOnly: true }] : []),
          ...(local ? [{ name: 'job', mountPath: '/job' }] : [])],
      }],
      // a check's files, unpacked on the node's own disk from the one archive the runner wrote to the volume (packed)
      volumes: [{ name: 'work', persistentVolumeClaim: { claimName: k8sPvc } }, ...(local ? [{ name: 'job', emptyDir: {} }] : [])],
    },
  }
}
type PodState = { phase: string; reason: string; message: string; waiting?: { reason: string; message?: string }; running?: object; terminated?: { exitCode: number; reason?: string } } | null | 'unknown'
async function podState(name: string): Promise<PodState> {
  const r = await kubectl(['get', 'pod', name, '-o', 'json'])
  if (r.code !== 0) return /NotFound|not found/.test(r.err) ? null : 'unknown'
  try {
    const p = JSON.parse(r.out)
    const s = p.status?.containerStatuses?.[0]?.state ?? {}
    const sched = (p.status?.conditions ?? []).find((c: { type: string }) => c.type === 'PodScheduled')
    return { phase: p.status?.phase ?? '', reason: p.status?.reason ?? (sched?.status === 'False' ? sched.reason : ''), message: p.status?.message ?? (sched?.status === 'False' ? sched.message : ''), waiting: s.waiting, running: s.running, terminated: s.terminated }
  } catch {
    return 'unknown'
  }
}
// waiting reasons a pod does not get past by waiting longer
const STUCK = new Set(['ErrImagePull', 'ImagePullBackOff', 'InvalidImageName', 'CreateContainerConfigError', 'CreateContainerError', 'RunContainerError'])
// a timestamp of kubectl logs --timestamps, comparable as text (nanoseconds written out)
const stamp = (ts: string) => ts.replace(/\.(\d+)Z$/, (_, f: string) => `.${f.padEnd(9, '0')}Z`).replace(/:(\d\d)Z$/, ':$1.000000000Z')
function podChild(name: string, pod: object, mark: string): PodChild {
  const stdout = new PassThrough(), stderr = new PassThrough(), stdin = new PassThrough()
  const events = new EventEmitter()
  let stopped = false, logs: ReturnType<typeof spawn> | null = null
  let began = () => {}
  const child: PodChild = {
    stdout, stderr, stdin, lost: '', started: new Promise<void>(resolve => { began = resolve }),
    on: (event, f) => events.on(event, f),
    stop: () => {
      stopped = true
      logs?.kill()
      void kubectl(['delete', 'pod', name, '--grace-period=0', '--force', '--wait=false'])
    },
  }
  // its end, once the pod is removed: a job is over only when nothing of it runs on
  let ending = false
  const end = (code: number) => {
    if (ending) return
    ending = true
    stdout.end()
    stderr.end()
    void kubectl(['delete', 'pod', name, '--wait=false']).finally(() => events.emit('close', code))
  }
  // its log from `since` on, the time of the last line given, `same` lines of which were given already (lines printed
  // together share a time); resolves when the follow ends
  let since = '', same = 0
  const follow = () => new Promise<void>(done => {
    let skip = same // the lines at `since` it gives again
    const c = (logs = spawn('kubectl', ['-n', k8sNamespace, 'logs', '-f', '--timestamps', ...(since ? [`--since-time=${since.replace(/\.(\d{9})Z$/, (_, f: string) => `.${f}Z`)}`] : []), name], { stdio: ['ignore', 'pipe', 'ignore'] }))
    let rest = Buffer.alloc(0)
    c.stdout!.on('data', (d: Buffer) => {
      rest = Buffer.concat([rest, d])
      for (let i; (i = rest.indexOf(10)) >= 0; rest = rest.subarray(i + 1)) {
        const line = rest.subarray(0, i), sp = line.indexOf(32)
        const ts = sp > 0 ? stamp(line.subarray(0, sp).toString()) : ''
        if (!ts || ts < since) continue
        if (ts === since && skip > 0) { skip--; continue }
        if (ts === since) same++
        else (since = ts), (same = 1)
        skip = 0
        stdout.write(Buffer.concat([line.subarray(sp + 1), Buffer.from('\n')]))
      }
    })
    c.on('error', () => done())
    c.on('close', () => done())
  })
  void (async () => {
    // made, once the namespace's quota has room for it (up to --k8s-wait)
    for (const until = Date.now() + k8sWaitMs; ;) {
      const made = await kubectl(['create', '-f', '-'], JSON.stringify(pod))
      if (made.code === 0) break
      if (stopped) return end(137)
      if (!/exceeded quota/.test(made.err) || Date.now() > until) {
        stderr.write(`kubectl create pod ${name}: ${lastLine(made.err) || `exit ${made.code}`}\n`)
        return end(125)
      }
      await sleep(Math.min(15_000, k8sWaitMs / 10))
    }
    // started: on a node, its image pulled (up to --k8s-wait)
    for (const until = Date.now() + k8sWaitMs; ; await sleep(3000)) {
      if (stopped) return end(137)
      const p = await podState(name)
      if (p === 'unknown') continue
      if (!p) {
        stderr.write(`pod ${name} was removed before it started\n`)
        return end(125)
      }
      if (p.running || p.terminated) break
      const stuck = p.waiting && STUCK.has(p.waiting.reason)
      if (stuck || p.phase === 'Failed' || Date.now() > until) {
        stderr.write(`pod ${name} did not start${stuck ? '' : p.phase === 'Failed' ? '' : ` in ${k8sWaitMs / 60_000} minutes`}: ${p.waiting?.reason ?? p.reason ?? p.phase}${p.waiting?.message ?? p.message ? `: ${(p.waiting?.message ?? p.message).slice(0, 300)}` : ''}\n`)
        await kubectl(['delete', 'pod', name, '--wait=false'])
        return end(125)
      }
    }
    stderr.write(mark)
    began()
    // its log to its end, the follow taken up again until the pod has ended or is gone
    for (;;) {
      await follow()
      if (stopped) return end(137)
      let p = await podState(name)
      for (let tries = 0; p === 'unknown' && tries < 20; tries++) await sleep(3000), (p = await podState(name))
      if (p === 'unknown') {
        child.lost = `the cluster could not be asked about pod ${name}`
        return end(137)
      }
      if (!p) {
        if (stopped) return end(137)
        child.lost = `pod ${name} is gone: its node went away (a spot instance reclaimed) or it was removed`
        return end(137)
      }
      if (p.terminated || p.phase === 'Failed' || p.phase === 'Succeeded') {
        await follow() // what it printed last, which a follow cut off may have missed
        if (p.reason === 'Evicted' && /ephemeral/i.test(p.message)) stdout.write(`slurmstepd: error: *** JOB ${name} CANCELLED DUE TO DISK LIMIT: ${p.message} ***\n`)
        else if (p.phase === 'Failed' && !p.terminated) child.lost = `pod ${name} ended without its job: ${p.reason || 'failed'}${p.message ? `: ${p.message.slice(0, 300)}` : ''}`
        else if (p.reason && p.reason !== 'DeadlineExceeded' && p.terminated?.reason !== 'OOMKilled' && p.terminated?.reason !== 'Completed' && p.terminated?.reason !== 'Error') child.lost = `pod ${name} ended by its node: ${p.reason}${p.message ? `: ${p.message.slice(0, 300)}` : ''}`
        return end(p.terminated?.exitCode ?? 137)
      }
      await sleep(2000)
    }
  })().catch(e => {
    stderr.write(`${(e as Error).message}\n`)
    end(125)
  })
  return child
}
// A job's folder whose files the pod left as root and the chmod at its end did not reach (it was stopped): a pod of the
// job's image, with the folder alone mounted, empties it, and the folder goes.
async function clearPod(work: string, image: string) {
  const name = `${containers}clear-${randomBytes(4).toString('hex')}`
  const pod = {
    apiVersion: 'v1', kind: 'Pod',
    metadata: { name, labels: { app: 'shuimu-runner', 'shuimu-runner': containers.slice(13, 21), 'shuimu-isolated': 'true' } },
    spec: {
      restartPolicy: 'Never', automountServiceAccountToken: false, enableServiceLinks: false, activeDeadlineSeconds: 1800,
      ...(Object.keys(k8sNodes).length ? { nodeSelector: k8sNodes } : {}),
      securityContext: { seccompProfile: { type: 'RuntimeDefault' } },
      containers: [{
        name: 'clear', image: podImage(image), command: ['bash', '-c', 'rm -rf /work/* /work/.[!.]* /work/..?*'],
        resources: { requests: { cpu: '1', memory: '1Gi' }, limits: { cpu: '1', memory: '1Gi' } },
        securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'], add: ['DAC_OVERRIDE', 'FOWNER'] } },
        volumeMounts: [{ name: 'work', mountPath: '/work', subPath: relative(k8sStage, work).split(sep).join('/') }],
      }],
      volumes: [{ name: 'work', persistentVolumeClaim: { claimName: k8sPvc } }],
    },
  }
  try {
    if ((await kubectl(['create', '-f', '-'], JSON.stringify(pod))).code !== 0) return
    await kubectl(['wait', '--for=jsonpath={.status.phase}=Succeeded', '--timeout=1800s', `pod/${name}`])
    rmSync(work, { recursive: true, force: true })
  } catch (e) {
    console.error(`${work} was not removed: ${(e as Error).message}`)
  } finally {
    await kubectl(['delete', 'pod', name, '--wait=false'])
  }
}

// --build-cache with --sandbox k8s: the same rule as buildCacheFor (a folder for each branch, main's seeding the rest,
// kept on main only when it passed, on a branch when it ran to its verdict), kept as one .tar.zst for each branch on the
// shared volume, <stage>/<dir>/cache/<repository and image>/<main|b-branch>.<when>.tar.zst, since a pod's own disk goes
// with it and the volume is slow at many small files (12-16: 4,000 files took 15 to 40 s to copy) but fast at one large
// one. The pod is given its branch's newest file, or main's, alone and read only (podFor), unpacks it at /cache before
// the job (BUILD_CACHE, as with Docker), or, where there is none yet, the image's own build; after a job that ran to its
// verdict it packs /cache into its own folder, and the runner moves that into the store as the branch's newest (a
// rename, on the same volume). What one branch's job writes is never another's to read, as with Docker. A file is never
// written again once made: a pod still reading one that a newer replaced keeps it for 13 hours more (past the longest
// time limit), and then it goes (trimPodCache); so does a branch's that no job used for a day, and, past --build-cache,
// the least recently used, main's last.
const CACHE_IN = `mkdir -p /cache && if [ -f /cache.tar.zst ]; then zstd -dcq /cache.tar.zst | tar -x -C /cache; elif [ -d /opt/proof/.lake/build ]; then cp -a /opt/proof/.lake/build/. /cache; fi; ${SETUP_JSON('/cache')} 2>/dev/null; chown -R 65534:65534 /cache; chmod 755 /cache`
// an image without zstd (python:3.12-slim, a challenge check's) keeps none, silently: 12-16 a challenge check's log ended in
// "zstd: command not found"
const CACHE_OUT = `if [ $rc -le 1 ] && command -v zstd >/dev/null; then ${SETUP_JSON('/cache')} 2>/dev/null; tar -C /cache -cf - . | zstd -q -3 -T"\${SLURM_CPUS_PER_TASK:-1}" > /work/.cache-out.tar.zst.part && { chown ${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0} /work/.cache-out.tar.zst.part 2>/dev/null; mv /work/.cache-out.tar.zst.part /work/.cache-out.tar.zst; }; fi`
// a store's files, newest first: { name: main or b-…, at: when the job that made it began, file }
const cached = (store: string) => (existsSync(store) ? readdirSync(store) : []).map(file => /^(main|b-[0-9a-f]{16})\.(\d+)\.tar\.zst$/.exec(file)).filter(m => !!m).map(m => ({ name: m[1], at: Number(m[2]), file: m[0] })).sort((a, b) => b.at - a.at)
function podCacheFor(job: Job, work: string): BuildCache | null {
  const image = job.image
  if (!buildCacheBytes || !image || !job.branch || job.kind !== 'check') return null
  const store = join(k8sStage, k8sSub, 'cache', createHash('sha256').update(`${image}\n${job.repo}`).digest('hex').slice(0, 16))
  mkdirSync(store, { recursive: true })
  const onMain = job.branch === (job.default_branch || 'main')
  const mine = onMain ? 'main' : `b-${createHash('sha256').update(job.branch).digest('hex').slice(0, 16)}`
  const all = cached(store)
  const from = all.find(f => f.name === mine) ?? all.find(f => f.name === 'main')
  const at = Date.now()
  // used: the trim keeps it longer. Only the file's owner may set its times; one a pod left as root before it was handed
  // to this runner (CACHE_OUT) is read all the same, and the trim then goes by when it was last read
  if (from) try { utimesSync(join(store, from.file), new Date(), statSync(join(store, from.file)).mtime) } catch {}
  return {
    dir: '/cache',
    tarball: from ? relative(k8sStage, join(store, from.file)).split(sep).join('/') : null,
    release: async code => {
      const made = join(work, '.cache-out.tar.zst')
      const ok = code === 0 || (!onMain && code === 1)
      const why = !ok ? (onMain ? 'it did not pass' : 'it did not run to a verdict') : !existsSync(made) ? 'it left none' : (cached(store).find(f => f.name === mine)?.at ?? 0) > at ? 'a job that began later left one already' : ''
      if (why) return console.log(`job ${job.id}: its build is not kept for ${job.repo} ${job.branch}: ${why}`)
      const file = join(store, `${mine}.${at}.tar.zst`)
      renameSync(made, file)
      console.log(`job ${job.id}: its build is kept for ${job.repo} ${job.branch} (${(statSync(file).size / 2 ** 30).toFixed(1)} GB)`)
      await trimPodCache().catch(e => console.error(`the build cache was not trimmed: ${(e as Error).message}`))
    },
  }
}
// A pod unpacks and packs the build within the job's time limit, which a Docker folder never cost (12-16: a BSD challenge
// check, 1 CPU and 300 s, spent 7 minutes on it and timed out after its verdict was written). So with --sandbox k8s
// only a check that reads BUILD_CACHE is given one: its script says so, or a file in its folder that the script names
// (checks/build.py).
// In a packed job's archive (packed): the files its script names are read out of it, relative to its folder there.
async function readsBuildCacheIn(job: Job, archive: string, cwd: string) {
  if (job.script.includes('BUILD_CACHE')) return true
  for (const [name] of job.script.matchAll(/[\w./-]+\.(?:py|sh|ts|js|mjs|lean|toml|json)\b/g)) {
    const path = posix.normalize(posix.join(cwd || '.', name))
    if (path.startsWith('..') || posix.isAbsolute(path)) continue
    if ((await said1('tar', ['-xOf', archive, '--', path])).includes('BUILD_CACHE')) return true
  }
  return false
}
function readsBuildCache(job: Job, dir: string) {
  if (job.script.includes('BUILD_CACHE')) return true
  for (const [name] of job.script.matchAll(/[\w./-]+\.(?:py|sh|ts|js|mjs|lean|toml|json)\b/g)) {
    const path = resolve(dir, name)
    if (!path.startsWith(dir + sep)) continue
    try { if (statSync(path).size < 4_000_000 && readFileSync(path, 'utf8').includes('BUILD_CACHE')) return true } catch {}
  }
  return false
}
async function trimPodCache() {
  const root = join(k8sStage, k8sSub, 'cache')
  const now = Date.now(), gone: string[] = []
  const live: { path: string; bytes: number; used: number; main: boolean }[] = []
  let total = 0
  for (const s of existsSync(root) ? readdirSync(root) : []) {
    // when the file after this one was made, by branch: a file is replaced by the next, not by the branch's newest
    // (12-22: main's newest was never 13 hours old, so none of main's went: 315 files, 580 GB)
    const next = new Map<string, number>()
    for (const f of cached(join(root, s))) {
      const path = join(root, s, f.file), st = statSync(path)
      const replaced = next.get(f.name)
      next.set(f.name, st.mtimeMs)
      if (replaced != null && now - replaced > 13 * 3_600_000) { gone.push(path); continue } // no pod reads it any more
      total += st.size // one replaced lately takes room too
      if (replaced == null) live.push({ path, bytes: st.size, used: st.atimeMs, main: f.name === 'main' })
    }
  }
  for (const f of live.sort((a, b) => Number(a.main) - Number(b.main) || a.used - b.used))
    if ((now - f.used > 86_400_000 && !f.main) || total > buildCacheBytes) {
      rmSync(f.path, { force: true }) // at once: a job that begins meanwhile must not be given it
      total -= f.bytes
      console.log(`build cache: removed ${f.path}`)
    }
  for (const path of gone) { // no job is given these; there may be hundreds, and rmSync would hold up every job's lease
    await rm(path, { force: true })
    console.log(`build cache: removed ${path}`)
  }
}

async function execute(job: Job) {
  const auth = `Job ${job.token}`
  if (job.kind === 'review') {
    // a site from before readings=none gives one all the same: it ends as one whose call never reached the model, which
    // the site asks again later and holds against nothing (src/jobs.ts readingDue)
    if (spentUp()) return finish(job.id, auth, { exit_code: 2, timed_out: false, summary: 'Not read: this reviewer’s readings have used up its day (--maintain-day-tokens). It reads again after 00:00 UTC.', cause: 'unreached' })
    if (job.maintain) return maintain(job, job.maintain, auth)
    // what it was to read is gone: the pull request or the issue was closed while the job waited
    return finish(job.id, auth, { exit_code: 2, timed_out: false, summary: 'Nothing to read: it is no longer open.' })
  }
  console.log(`job ${job.id}: ${job.name} (${job.kind}) for ${job.repo}`)
  // the lease is kept from the start, since fetching and unpacking the files can take a while; 409 means the job no
  // longer runs (cancelled, or lost)
  let gone = false
  const alive = setInterval(() => call(`/api/runner/jobs/${job.id}/log`, auth, { body: '' }).then(res => { if (res.status === 409) gone = true }, () => null), 30_000)
  let work = ''
  let cache: BuildCache | null = null
  let cacheCode: number | null = null
  let gpus: string[] = []
  let held = 0
  // what it is expected to write and has written (--min-free), counted from its lease: its files come first
  const writes = { expect: job.kind === 'room' ? 0 : expected(kindOf(job)), wrote: 0 }
  let peak = 0
  writing.add(writes)
  try {
    if (job.gpus > gpuIds.length) {
      const why = `The job asks for ${job.gpus} GPU${job.gpus === 1 ? '' : 's'}; this runner has ${gpuIds.length}.`
      await finish(job.id, auth, { exit_code: 2, timed_out: false, summary: why })
      return console.error(`job ${job.id}: ${why}`)
    }
    // what an older site leased without asking whether it fits waits here, keeping its lease
    const fits = () => job.gpus <= gpuFree.length && (job.kind === 'room' || job.cpus <= cpusFree())
    while (!fits() && !gone && !quit.signal.aborted) await sleep(2000)
    if (gone) return console.log(`job ${job.id}: cancelled by the site`)
    if (!fits()) return finish(job.id, auth, { exit_code: 2, timed_out: false, summary: 'The runner stopped before the job could start.', halted: true })
    gpus = gpuFree.splice(0, job.gpus)
    cpusHeld += held = cpuCap && job.kind !== 'room' ? job.cpus : 0
    // A check in a pod gets its files as one archive on the shared volume, which the pod unpacks on its node's own disk
    // (/job): written there file by file, a tree of 23,577 (Poincaré) took minutes to write and, removed, held up the
    // runner (12-17), and a Yang–Mills check that built in a minute took three. Batch jobs and tables, whose files the
    // runner reads back as they are written, keep their folder on the volume.
    const packed = k8s && job.kind === 'check'
    if (k8s) {
      waitingStage.add(job.id)
      try {
        while (!stageTurn(job.id) && !gone && !quit.signal.aborted) await sleep(500)
      } finally {
        waitingStage.delete(job.id)
      }
      if (gone) return console.log(`job ${job.id}: cancelled by the site`)
      // a runner stopping starts nothing more: every job still waiting here went in at once (12-17, 172 writers)
      if (quit.signal.aborted) return finish(job.id, auth, { exit_code: 2, timed_out: false, summary: 'The runner stopped before the job could start.', halted: true })
      staging++
    }
    try {
      // a transfer the line breaks off, or a connection that fails, is fetched again into a fresh folder: three times in
      // all, 2 and then 4 seconds apart (a broken transfer failed the job, which nothing ran again)
      for (let tries = 1; ; tries++) {
        try {
          work = mkdtempSync(join(k8s ? join(k8sStage, k8sSub, 'jobs') : tmpdir(), `scienceslack-job-${job.id}-`))
          // a batch job's files are its commit's whole tree: kept here, they are not fetched again (stored). Only the
          // first try goes that way, so that a store that fails (a full disk) fails no job the site's own files would run
          const kept = cacheBytes && job.kind === 'batch' && tries === 1 ? join(cacheDir, `${createHash('sha256').update(`${server}\n${job.repo}\n${job.code}\ncode`).digest('hex')}.tar`) : ''
          // or they come from this machine's mirror of the repository (mirrored), on the first try too: where it cannot
          // give them, or what it gives does not unpack, they come from the site. So does what a check judges, when
          // that is its commit's whole tree: a check the site gave no plan (--plan among its script's arguments, as
          // the site sends it; with one, which paths it gets is the site's to say). A check's own code is the site's.
          const take = async (part: 'code' | 'input', sha: string, dir: string, whole: boolean) => {
            const mirror = sourceGit && whole && tries === 1 ? await mirrored(job.repo, sha) : null
            if (mirror) console.log(`job ${job.id}: ${part} source from ${'dir' in mirror ? `the mirror (${mirror.note})` : `the site (${mirror.why})`}`)
            if (mirror && 'dir' in mirror) await unpackMirror(job.id, mirror.dir, sha, dir)
            else await unpack(auth, job.id, part, dir, part === 'code' ? kept : '')
          }
          if (packed) {
            await fetchArchive(auth, job.id, 'code', join(work, CODE_TAR))
            if (job.input) await fetchArchive(auth, job.id, 'input', join(work, INPUT_TAR))
          } else {
            await take('code', job.code, work, job.kind === 'batch')
            if (job.input) await take('input', job.input, join(work, 'input'), job.kind === 'check' && !job.script_args?.includes('--plan'))
          }
          break
        } catch (e) {
          if (work) rmSync(work, { recursive: true, force: true })
          work = ''
          if (tries === 3 || gone) throw e
          await sleep(2000 * tries)
        }
      }
    } catch (e) {
      // it never started here (a full disk, files that would not come whole): it ends now, and the site runs it again as
      // one its machine lost (fault, src/jobs.ts endJob)
      const why = `The runner could not set the job up: ${(e as Error).message}`.slice(0, 300)
      await finish(job.id, auth, { exit_code: 2, timed_out: false, summary: why, fault: why })
      return console.error(`job ${job.id}: ${why}`)
    } finally {
      if (k8s) staging--
    }
    const outFile = outputFile(work, job.cwd, job.output)
    if (!outFile) {
      const why = `--output=${job.output} is not a file inside the job's directory (${job.cwd || '.'}): the runner ran nothing and wrote nothing there.`.slice(0, 300)
      await finish(job.id, auth, { exit_code: 2, timed_out: false, summary: why })
      return console.error(`job ${job.id}: ${why}`)
    }
    const dir = join(work, job.cwd)
    mkdirSync(dir, { recursive: true })
    const script = join(work, `.slurm-${job.id}.sh`)
    writeFileSync(script, job.script)
    const before = snapshot(dir)
    const inDocker = sandbox === 'docker'
    // in a container, here or a pod's: its folder is /work there
    const contained = inDocker || k8s
    if (inDocker) ranOn(job.image || 'debian:stable-slim')
    const at = (p: string) => (contained ? `/work/${relative(work, p).split(sep).join('/')}`.replace(/\/$/, '') : p)
    // where a packed job's own files are in its pod: unpacked on the node's disk, not on the volume
    const inPod = (p: string) => (packed ? `/job/${relative(work, p).split(sep).join('/')}`.replace(/\/$/, '') : at(p))
    // a copy of the Lean build its branch left last time, or main's (--build-cache), mounted at /cache: what the commit
    // changed is compiled on top of it, and it becomes what the branch's next job starts from. Taken before the job's
    // environment is made, which names it (until 12-08 it came after, and no job was ever told of it)
    cache = inDocker ? await buildCacheFor(job) : k8s && (packed ? await readsBuildCacheIn(job, join(work, CODE_TAR), job.cwd) : readsBuildCache(job, dir)) ? podCacheFor(job, work) : null
    if (cache) console.log(`job ${job.id}: building on ${cache.dir}`)
    const env: Record<string, string> = {
      SLURM_JOB_ID: String(job.id), SLURM_JOB_NAME: job.name, SLURM_SUBMIT_DIR: inPod(dir), SLURM_CPUS_PER_TASK: String(job.cpus), SLURM_MEM_PER_NODE: String(job.mem_mb),
      SLURM_JOB_PARTITION: job.partition, SLURM_JOB_NODELIST: me.name, SLURM_NTASKS: '1', SLURM_GPUS: String(job.gpus),
      // which of the host's GPUs it holds; in Docker the container sees only those, numbered from 0, and run directly
      // it is shown only those (none, if it asked for none)
      ...(gpus.length ? { SLURM_JOB_GPUS: gpus.join(',') } : {}),
      ...(contained ? {} : { CUDA_VISIBLE_DEVICES: gpus.join(','), NVIDIA_VISIBLE_DEVICES: gpus.join(',') }),
      // what is judged or worked on: the pushed commit (a check's input; a batch job's own checkout) and its route's folder
      SS_INPUT: inPod(job.input ? join(work, 'input') : work), SS_ROUTE_DIR: job.route_dir,
      // the build kept between jobs (--build-cache), for a check that builds (scripts/lean-ci/build.py): the commit's
      // build goes there, never the approved one, which stays the image's own
      ...(cache ? { BUILD_CACHE: '/cache' } : {}),
      // no __pycache__ beside what the job read: in Docker it is root's, and this runner could not remove it (clear)
      PYTHONDONTWRITEBYTECODE: '1',
      // a room (a game played live) is told who sits where
      ...(job.room ? { SS_ROOM: JSON.stringify(job.room) } : {}),
    }
    // what followed the script on sbatch's command line goes to it as $1 $2 …, each in single quotes, as written
    const argv = (job.script_args ?? []).map(a => ` '${a.replace(/'/g, `'\\''`)}'`).join('')
    // Docker's own failure (its daemon, an image it cannot pull, a full disk under it, a device it lacks) comes before
    // the job's command starts, and nothing the job prints can say it for it: the container's first line on stderr is a
    // mark only this runner knows, and a container that ended without it never ran the job (fault, below)
    const mark = contained ? `shuimu-started-${randomBytes(8).toString('hex')}\n` : ''
    // a pod says its mark itself, once it runs (podChild); what it wrote in its folder is made everyone's as it ends: its
    // files are root's on the shared volume, and this runner removes the folder as another user
    // In a pod the time limit is the script's alone, kept there (timeout): what comes after it, packing the build and
    // making what the pod wrote the runner's to remove, is not the job's. 12-17 a Poincaré challenge check printed its
    // verdict and was stopped at its 300 s while chmod walked its 23,577 files on the shared volume. The runner's own
    // stop comes 15 minutes later, for a pod that hangs past it.
    const runIt = `bash "${at(script)}"${argv}`
    const timed = `s=$(date +%s); if command -v timeout >/dev/null; then timeout -s KILL ${job.time} ${runIt}; else ${runIt}; fi; rc=$?; if [ $rc -ne 0 ] && [ $(( $(date +%s) - s )) -ge ${job.time} ]; then echo "slurmstepd: error: *** JOB ${job.id} ON ${me.name} CANCELLED AT $(date -u +%Y-%m-%dT%H:%M:%S) DUE TO TIME LIMIT ***"; : > /work/.timed-out; fi`
    // a packed job's files unpacked first, as root, owned by root as the runner's own were by it; the score a check that
    // measures wrote goes back to the volume, where the runner reads it
    const unpackIn = `mkdir -p /job && tar --no-same-owner -xf /work/${CODE_TAR} -C /job && { [ ! -f /work/${INPUT_TAR} ] || { mkdir -p /job/input && tar --no-same-owner -xf /work/${INPUT_TAR} -C /job/input; }; } && mkdir -p "${inPod(dir)}" || { echo "the pod could not unpack the job's files" >&2; exit 2; }`
    const scoreOut = packed && job.metrics ? (rel => `{ [ -f "/job/${rel}" ] && mkdir -p "$(dirname "/work/${rel}")" && cp -f "/job/${rel}" "/work/${rel}"; } 2>/dev/null; `)(relative(work, join(dir, job.metrics.split('/').join(sep))).split(sep).join('/')) : ''
    // DistriLake (--k8s-dlake): a check of the project's own, in a pod, may ask for peers; its pods' CPUs and slots, and
    // how it splits, are the project's from --k8s-tune, or the flags'
    const dlake = k8s && packed && dlakeable(job)
    const dlakeSecret = dlake ? randomBytes(16).toString('hex') : '', tuned = tuneFor(job)
    if (dlake && k8sTune) console.log(`job ${job.id}: tuned for ${job.repo}: its pod ${tuned.main} CPUs, peers ${tuned.peer}, ${tuned.slots} slots each, a pod per ${tuned.per} modules, at most ${tuned.pods}`)
    // its folder of meetings (.dlake), open to the user the build runs as (a Lean check compiles as nobody): the job's
    // folder lets it through (711, not list) and that one lets it write
    if (dlake) { chmodSync(work, 0o711); mkdirSync(join(work, '.dlake'), { recursive: true }); chmodSync(join(work, '.dlake'), 0o777) }
    const command = k8s ? `${k8sUsage ? 'T0=$(date +%s)\n' : ''}${packed ? `${unpackIn}\n` : ''}${dlake ? `${dlakeIn(1, dlakeSecret, tuned)}\n` : ''}${cache ? `${CACHE_IN}\n` : ''}${job.setup ? `${job.setup}\n` : ''}${timed}; ${scoreOut}${cache ? `${CACHE_OUT}; ` : ''}${k8sUsage ? `${usageTo('/work/.usage-1')}; ` : ''}chmod -R a+rwX /work 2>/dev/null; exit $rc`
      : `${mark ? `echo ${mark.trim()} >&2\n` : ''}${job.setup ? `${job.setup}\n` : ''}exec bash "${at(script)}"${argv}`
    const name = `${containers}${job.id}`
    // from when what is in its copy of the kept build is its own: what it compiles there is written like anything else
    // (--disk), and the copy itself, a reflink, is not (until 12-09 a du of the folder less the one before, which counted
    // the copy's shared blocks and missed every file the job compiled again in place of one it was given)
    const since = Math.floor(Date.now() / 1000) - 1, startedAt = Date.now()
    const podSub = relative(k8sStage, work).split(sep).join('/')
    const mainPod = k8s ? podFor(job, name, podSub, inPod(dir), env, command, cache?.tarball, packed, dlake ? tuned.main : null) : null
    const child: Child = k8s ? podChild(name, dlake ? withDlake(mainPod!) : mainPod!, mark)
      : inDocker
      // A check may compile and run what a route submitted (TCSExam's solvers, 11-28), as root in the container: it keeps
      // only the capabilities writing its files needs (root writes into the runner's own folders), cannot gain more through
      // a setuid file, and cannot fork without end.
      // ponytail: a fixed 4096 tasks (threads count); a job that needs more is to say so before this becomes an option
      ? spawn('docker', ['run', '--rm', ...(job.room ? ['-i'] : []), '--name', name, '--network', 'none', '--cpus', String(job.cpus), '--memory', `${job.mem_mb}m`,
          '--cap-drop', 'ALL', ...['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'SETUID', 'SETGID', 'KILL'].flatMap(cap => ['--cap-add', cap]), '--security-opt', 'no-new-privileges', '--pids-limit', '4096',
          ...(gpus.length ? ['--gpus', `"device=${gpus.join(',')}"`] : []), ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
          '-v', `${work}:/work`, ...(cache ? ['-v', `${cache.dir}:/cache`] : []), '-w', at(dir), job.image || 'debian:stable-slim', 'bash', '-c', command])
      : spawn('bash', ['-c', command], { cwd: dir, detached: true, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: work, LANG: 'C.UTF-8', ...env } })
    // Windows has no process groups: process.kill(-pid) reaches nothing there, and a job ran on past its time limit, a
    // cancel and the runner's own stop, holding its place until it ended by itself. taskkill /t ends the tree its first
    // process started.
    const stop = () => {
      if (k8s) (child as PodChild).stop()
      else if (inDocker) spawnSync('docker', ['kill', name], { stdio: 'ignore' })
      else if (platform() === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
      else
        try {
          process.kill(-child.pid!, 'SIGKILL')
        } catch {}
    }
    // Everything the job prints goes to its --output file, as on a cluster, and to the site's log as it comes.
    mkdirSync(dirname(outFile), { recursive: true })
    const out = createWriteStream(outFile)
    let pending: Buffer[] = []
    let printed = 0 // bytes the job has printed: pending is always the last of them, so a chunk knows where it starts
    let tail = Buffer.alloc(0)
    let sent = Date.now()
    let timedOut = false
    // The log goes as bytes, and the site decodes it once, so a character split between two reads stays whole.
    const take = (d: Buffer | string) => {
      const b = typeof d === 'string' ? Buffer.from(d) : d
      out.write(b)
      pending.push(b)
      printed += b.length
      tail = Buffer.concat([tail, b]).subarray(-4000)
    }
    // A room's lines that start with "@shuimu " are what it says to its seats: they go to the site, not to the log, which
    // anyone may read; what the site tells the room comes back on its standard input. The container stays offline.
    const said: { m: unknown; size: number }[] = []
    let line = ''
    if (job.room) {
      const text = new StringDecoder('utf8') // its lines are read as text: a character may be split between two reads
      child.stdout.on('data', (d: Buffer) => {
        const lines = (line + text.write(d)).split('\n')
        line = lines.pop()!
        for (const l of lines) {
          if (!l.startsWith('@shuimu ')) { take(`${l}\n`); continue }
          if (l.length > 500_007) { take('a message of the room over 500 KB was dropped\n'); continue } // as the site would
          try {
            const m = JSON.parse(l.slice(7))
            said.push({ m, size: l.length - 7 })
            if (m?.end) child.stdin.end() // the game is over: nothing more to tell it
          } catch {
            take(`${l}\n`)
          }
        }
      })
      child.stdin.on('error', () => {}) // the room may exit before it is told everything
    } else child.stdout.on('data', take)
    // what Docker says on stderr before the mark is held until the mark comes, and goes to the log without it
    let unmarked: Buffer | null = mark ? Buffer.alloc(0) : null
    child.stderr.on('data', (d: Buffer) => {
      if (!unmarked) return take(d)
      unmarked = Buffer.concat([unmarked, d])
      const i = unmarked.indexOf(mark)
      if (i < 0) return
      const rest = unmarked.subarray(i + mark.length)
      if (i) take(unmarked.subarray(0, i))
      unmarked = null
      if (rest.length) take(rest)
    })
    let ended = false
    // What the room said goes to the site in order: one request at a time, in batches the site takes whole (100
    // messages, about a megabyte). A batch that fails is sent again; 409 means the job no longer runs.
    let sending: Promise<boolean> | null = null
    const send = async () => {
      let k = 0, size = 0
      while (k < said.length && k < 100 && (size += said[k].size) <= 1_000_000) k++
      if (!k) return true
      const res = await call(`/api/runner/jobs/${job.id}/room`, auth, { json: { messages: said.slice(0, k).map(x => x.m) } }).catch(() => null)
      if (res?.ok) said.splice(0, k)
      else if (res?.status === 409) {
        gone = true
        stop()
      }
      return !!res?.ok
    }
    const speak = () => (sending ??= send().finally(() => (sending = null)))
    const speaking = job.room ? setInterval(speak, 100) : undefined
    const listen = async () => {
      let after = 0
      while (!ended && !gone) {
        const res = await call(`/api/runner/jobs/${job.id}/room?after=${after}&wait=1`, auth).catch(() => null)
        const got = res?.ok ? ((await res.json().catch(() => null)) as { inbox: { n: number }[] } | null) : null // an answer the line cut off is asked again
        if (!got) { await sleep(1000); continue }
        for (const m of got.inbox) {
          after = m.n
          const { n, ...rest } = m
          if (!ended) child.stdin.write(`${JSON.stringify(rest)}\n`)
        }
      }
    }
    if (job.room) void listen()
    // Sending the log also renews the lease, so a quiet job still says it is alive every half minute. Each chunk says
    // where it starts in what the job printed (?at=), so one sent again after a lost reply is not written twice, and a
    // flood, which sends only its latest 900 KB, leaves a line on the site saying how much was skipped. One request at a
    // time, so chunks arrive in order. Only 409 (it no longer runs: cancelled, or lost) stops the job; any other failure
    // is sent again.
    let flushing = false
    const flush = async () => {
      if (flushing || (!pending.length && Date.now() - sent < 30_000)) return
      flushing = true
      try {
        const all = Buffer.concat(pending)
        const chunk = all.subarray(-900_000) // under the 1 MB a request may carry
        const at = printed - chunk.length
        pending = []
        sent = Date.now()
        const res = await call(`/api/runner/jobs/${job.id}/log?at=${at}`, auth, { body: new Uint8Array(chunk) }).catch(() => null)
        if (res?.status === 409) {
          gone = true
          stop()
        } else if (!res?.ok) pending.unshift(chunk)
      } finally {
        flushing = false
      }
    }
    const ticker = setInterval(flush, 1000)
    // --checkpoint=N: every N minutes what a batch job has written so far goes back, so a job killed later, or whose
    // machine is lost, still leaves it (the site makes its result commit from what came back)
    const sentAt = new Map<string, string>()
    let rounding = false // one round at a time; the job's end waits for one under way
    const checkpoint = job.kind === 'batch' && job.checkpoint ? setInterval(async () => {
      if (rounding) return
      rounding = true
      try { // a round that fails (a folder the job removes as it is read) is tried again at the next, never ends the runner
        for (const [path, stamp] of snapshot(dir)) if (before.get(path) !== stamp && sentAt.get(path) !== stamp && path !== job.output) {
          sentAt.set(path, stamp)
          // a refused one waits for a change; one the job's full 20 MB kept out waits for its end
          if (['failed', 'full'].includes(await upload(auth, job.id, dir, path).catch(() => 'failed'))) sentAt.delete(path)
        }
      } catch (e) {
        console.error(`job ${job.id}: checkpoint skipped: ${(e as Error).message}`)
      } finally {
        rounding = false
      }
    }, job.checkpoint * 60_000) : null
    // its time counts from when it runs: a pod that waited for room in the quota, a node or its image has not begun
    // (12-16: three p-vs-np checks waited nine minutes for the quota and were stopped at 30 minutes, 21 into the job)
    let deadline: ReturnType<typeof setTimeout> | undefined
    const arm = () => (deadline = setTimeout(() => {
      timedOut = true
      take(`slurmstepd: error: *** JOB ${job.id} ON ${me.name} CANCELLED AT ${new Date().toISOString().slice(0, 19)} DUE TO TIME LIMIT ***\n`)
      stop()
    }, (job.time + (k8s ? 900 : 0)) * 1000))
    if (k8s) void (child as PodChild).started.then(() => { if (!ended) arm() })
    else arm()
    // --disk: what it has written in all, in its folder here and, in Docker, in its container's own layer and what it
    // added to the kept build (--build-cache), looked at every ten seconds; past the limit it is stopped as at its time
    // limit, and its last line says why. A check that filled the disk took the machine's other jobs with it, and on a
    // runner beside the site, the site.
    // The same measure tells --min-free what it has written so far, once a minute where there is no --disk.
    let ticks = 0, grown = 0, measuring = false
    const disk = diskBytes || minFree ? setInterval(async () => {
      if (measuring) return
      measuring = true
      try {
        // the job's build folder once a minute: a walk over its 70,000 to 230,000 files (Yang–Mills, Hodge) every ten
        // seconds for every job was a load of its own
        if (cache && inDocker && (!diskBytes || ++ticks % 6 === 1)) grown = await ownBytes(cache.dir, since)
        const used = (await written(work)) + (inDocker ? await layer(name) : 0) + grown
        writes.wrote = used
        peak = Math.max(peak, used)
        if (!diskBytes || ended || used <= diskBytes) return
        clearInterval(disk!)
        take(`slurmstepd: error: *** JOB ${job.id} ON ${me.name} CANCELLED AT ${new Date().toISOString().slice(0, 19)} DUE TO DISK LIMIT (${Math.ceil(used / 2 ** 20)} MB written, --disk ${Math.floor(diskBytes / 2 ** 20)} MB) ***\n`)
        stop()
      } finally {
        measuring = false
      }
    }, diskBytes ? 10_000 : 60_000) : null
    // Lake's setup.json files a Lean check wrote, swept from its container once a minute (sweep, above). It runs as root
    // in the container, as the check itself does; one still under way when the next minute comes is let be.
    let sweeping = false
    // Not while DistriLake builds (from its go to its built, DLAKE_LAKE): it reads a module's setup.json long after
    // writing it, and peers are sent the module's files with it (12-17: NS builds failed on ones swept).
    const dlaking = () => dlake && existsSync(join(work, '.dlake', 'go')) && !existsSync(join(work, '.dlake', 'built'))
    const sweeper = contained && job.kind === 'check' ? setInterval(() => {
      if (sweeping || ended || dlaking()) return
      sweeping = true
      void (k8s ? run('kubectl', ['-n', k8sNamespace, 'exec', name, '--', 'sh', '-c', sweep(since)]) : run('docker', ['exec', name, 'sh', '-c', sweep(since)])).finally(() => { sweeping = false })
    }, 60_000) : null
    // the runner stopping ends it as its time limit would; it failed, since it could not finish here
    let halted = ''
    const halt = () => {
      halted = `slurmstepd: error: *** JOB ${job.id} ON ${me.name} CANCELLED AT ${new Date().toISOString().slice(0, 19)} DUE TO NODE SHUTDOWN ***`
      take(`${halted}\n`)
      stop()
    }
    stops.add(halt)
    if (quit.signal.aborted) halt()
    // DistriLake's peers (--k8s-dlake): started once the job's own pod asks for them (DLAKE_LAKE writes how many to
    // .dlake/want), and all removed as the job ends. A peer runs the job's script
    // as the job's own pod does, its output to .dlake/peer-<n>.log, until the build it joins.
    let peers = 0, peering: Promise<void> | null = null
    const peerCommand = (i: number) => `${k8sUsage ? 'T0=$(date +%s)\n' : ''}${unpackIn}\n${dlakeIn(i, dlakeSecret, tuned)}\n${cache ? `${CACHE_IN}\n` : ''}${job.setup ? `${job.setup}\n` : ''}` +
      `{ if command -v timeout >/dev/null; then timeout -s KILL ${job.time} ${runIt}; else ${runIt}; fi; } > ${DLAKE_RDV}/peer-${i}.log 2>&1; ${k8sUsage ? `${usageTo(`${DLAKE_RDV}/usage-${i}`)}; ` : ''}exit 0`
    const asking = dlake ? setInterval(() => {
      if (peers || ended) return
      let want = 0
      try { want = Math.min(tuned.pods, Math.floor(Number(readFileSync(join(work, '.dlake', 'want'), 'utf8'))) || 0) } catch { return }
      if (want < 2) { peers = -1; return }
      peers = want
      cpusHeld += (want - 1) * job.cpus
      peering = (async () => {
        const made = await Promise.all(Array.from({ length: want - 1 }, (_, k) => k + 2).map(async i => {
          const pod = withDlake(podFor(job, `${name}-p${i}`, podSub, inPod(dir), env, peerCommand(i), cache?.tarball, packed, tuned.peer))
          Object.assign(pod.metadata.labels, { 'shuimu-peer': String(i) })
          // pods made at once race on the namespace's quota, which refuses all but one of them as changed meanwhile
          // (Conflict, 12-17): tried again
          let r = await kubectl(['create', '-f', '-'], JSON.stringify(pod))
          for (let t = 1; t < 10 && r.code !== 0 && /Conflict|has been modified/.test(r.err); t++) {
            await sleep(500 * t + Math.floor(Math.random() * 500))
            r = await kubectl(['create', '-f', '-'], JSON.stringify(pod))
          }
          return r.code === 0 ? '' : `${i}: ${r.err.trim().split('\n').at(-1)}`
        }))
        const failed = made.filter(Boolean)
        // how many pods there are (its own and the peers started): DLAKE_LAKE builds with those that come
        try { writeFileSync(join(work, '.dlake', 'started'), String(want - failed.length)) } catch {}
        console.log(`job ${job.id}: DistriLake asked for ${want} pods; ${want - 1 - failed.length} peers started${failed.length ? ` (not ${failed.join('; ')})` : ''}`)
      })()
    }, 3000) : undefined
    const code = await new Promise<number>(resolve => child.on('close', c => resolve(c ?? 137)))
    clearInterval(asking)
    // what DLAKE_LAKE said (a check's script may keep Lake's output to itself): to the job's log, after the job's own;
    // its summary is still the job's own last line (12-17: it was DistriLake's for a while)
    const own = tail
    if (dlake) try { const said = readFileSync(join(work, '.dlake', 'said')); if (said.length) take(said.subarray(-20_000)) } catch {}
    if (peers > 1) await peering
    // what its pods used, for scripts/k8s-tune.ts (--k8s-usage); the peers' as they ended, before they are removed
    if (k8s && k8sUsage) usageLine(job, work, code, Date.now() - startedAt, dlake ? tuned : null, Math.max(1, peers))
    if (peers > 1) {
      cpusHeld -= (peers - 1) * job.cpus
      void kubectl(['delete', 'pods', '-l', `shuimu-runner=${containers.slice(13, 21)},shuimu-job=${job.id},shuimu-peer`, '--wait=false'])
    }
    // the pod stopped the script at its time limit, and said so in its log
    if (k8s && existsSync(join(work, '.timed-out'))) {
      timedOut = true
      rmSync(join(work, '.timed-out'), { force: true })
    }
    cacheCode = timedOut || halted ? null : code
    stops.delete(halt)
    ended = true
    // the container never ran the job: all it printed is Docker's, and the last of it says why (the site runs a check
    // so ended again, src/jobs.ts endJob). One this runner stopped is no such fault. Docker's usage hint ("Run 'docker run
    // --help' …") is no reason, and an image it found neither here nor at a registry is said so (Hodge, 12-02: its build
    // read "Environment fault, not scored: Run 'docker run --help' for more information" while its image was not built)
    const told = unmarked ? unmarked.toString().split('\n').map(l => l.trim()).filter(l => l && !l.includes("'docker run --help'")) : []
    const fault = k8s && (child as PodChild).lost && !timedOut && !halted ? (child as PodChild).lost : unmarked && code !== 0 && !timedOut && !halted
      ? `${told.some(l => l.startsWith('Unable to find image')) ? `the image ${job.image || 'debian:stable-slim'} is not on this runner, and Docker could not pull it: ` : ''}${told.at(-1) || `docker run ended ${code} before the job started`}` : ''
    if (unmarked?.length) take(unmarked)
    clearInterval(speaking)
    if (line && job.room) take(line)
    for (let tries = 0; said.length && !gone && tries < 30; tries++) if (!(await speak())) await sleep(1000)
    clearInterval(ticker)
    if (checkpoint) clearInterval(checkpoint)
    clearTimeout(deadline)
    if (disk) clearInterval(disk)
    if (sweeper) clearInterval(sweeper)
    // what it wrote at most, for the next job of its kind (--min-free); one stopped before it ran a minute says nothing
    if (peak) wrote(kindOf(job), peak)
    await new Promise(resolve => out.end(resolve))
    // the rest of the log, after a send still under way: a few tries, as the site may be slow to answer
    for (let tries = 0; tries < 5 && (flushing || pending.length); tries++) {
      while (flushing) await sleep(100)
      await flush()
    }
    if (gone) return console.log(`job ${job.id}: cancelled by the site`)
    // What the job left goes back unless a checkpoint brought it as it is. First the site is told what it left, which drops
    // what a checkpoint brought and the job removed, so their room is free again; then the files go, smallest first, so
    // that as many fit as can. A checkpoint that filled the 20 MB with scratch the job then removed kept out the final
    // version of what it had brought and the --output file: the job ended with a stale result and no log.
    if (job.kind === 'batch' || job.kind === 'room') {
      while (rounding) await sleep(100)
      const after = snapshot(dir)
      const left = [...after].filter(([path, stamp]) => before.get(path) !== stamp).map(([path]) => path)
      if (checkpoint) await insist(`/api/runner/jobs/${job.id}/outputs`, auth, { body: left.join('\n') }, 4, 30_000)
      filled.delete(job.id)
      const size = (path: string) => Number(after.get(path)!.split(':')[0])
      for (const path of left.sort((a, b) => size(a) - size(b))) if (sentAt.get(path) !== after.get(path)) await upload(auth, job.id, dir, path)
    }
    // a check that measures sends back the score it wrote to its declared file, and nothing else
    if (job.kind === 'check' && job.metrics) {
      const file = job.metrics.split('/').join(sep)
      const stamp = snapshot(dir).get(file)
      if (stamp && before.get(file) !== stamp) await upload(auth, job.id, dir, file)
    }
    const summary = halted || (own.toString().split('\n').map(l => l.trim()).filter(Boolean).pop() ?? '')
    filled.delete(job.id)
    // halted: whether this runner stopped it as it shut down, said either way, so the site reads no stop from the job's
    // own words (a last line that says DUE TO NODE SHUTDOWN)
    await finish(job.id, auth, { exit_code: code, timed_out: timedOut, summary, halted: !!halted, ...(fault ? { fault } : {}) })
    console.log(`job ${job.id}: ${timedOut ? 'TIMEOUT' : `exit ${code}`}`)
  } finally {
    clearInterval(alive)
    writing.delete(writes)
    gpuFree.push(...gpus)
    cpusHeld -= held
    // the folder it built in becomes its branch's, or goes (not awaited: the job's place is free already)
    if (cache) { cache.release(cacheCode).catch(e => console.error(`job ${job.id}: its build folder was not kept: ${(e as Error).message}`)); cache = null }
    if (work) clear(work, job.image)
  }
}
// What a folder holds and what a container wrote outside the folders it was given (Docker's SizeRw), in bytes; 0 where
// it cannot be asked (the folder or the container is gone).
const said1 = (cmd: string, args: string[]) => new Promise<string>(done => {
  let text = ''
  const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] })
  c.stdout.on('data', d => { text += d })
  c.on('error', () => done(''))
  c.on('close', () => done(text))
})
const written = async (dir: string) => (Number.parseInt(await said1('du', ['-sk', dir])) || 0) * 1024
const layer = async (name: string) => Number.parseInt(await said1('docker', ['inspect', '--size', '--format', '{{.SizeRw}}', name])) || 0
// A job's folder, removed. What its container wrote there as root (a build's objects, a cache) is not this user's to
// remove: every such check left its folder in the temporary directory and its end said EACCES (ops.md, 11-22). Where
// plain removal fails on a runner that sandboxes, a container of the job's image, started as the job's was, empties
// the folder first.
function clear(work: string, image: string) {
  // on the shared volume a folder of 23,577 files takes a while to remove, and done here it held up every lease's renewal
  // (12-17: fifteen Poincaré checks lost theirs at once): removed in the background there
  if (k8s) return void rm(work, { recursive: true, force: true }).catch(() => clearPod(work, image))
  try {
    rmSync(work, { recursive: true, force: true })
  } catch (e) {
    if (k8s) return void clearPod(work, image)
    if (sandbox !== 'docker') throw e
    spawnSync('docker', ['run', '--rm', '--network', 'none', '-v', `${work}:/work`, image || 'debian:stable-slim', 'bash', '-c', 'rm -rf /work/* /work/.[!.]* /work/..?*'], { stdio: 'ignore', timeout: 60_000 })
    rmSync(work, { recursive: true, force: true })
  }
}

// The files go into tar as they come, not held whole first and handed to a tar that stops the event loop while it runs:
// a member's 600 MB tree (ramsey-r46, 11-11), fetched by dozens of checks at once, held 30-40 GB in a checks runner, and
// its fetches failed. GNU tar exits once it has read the archive's end, often before the response has ended, which
// closes its input under the copy: that is no error, and tar's exit says whether the files came whole (63c0d63 took that
// close for a failure and failed 531 checks, 11-11 12:25-12:45; macOS's tar reads to the end, so its tests passed).
async function source(auth: string, id: number, part: string) {
  const res = await call(`/api/runner/jobs/${id}/source?part=${part}`, auth).catch((e: Error) => {
    throw new Error(`could not fetch the ${part} files: ${e.message} (${String(e.cause ?? '')})`)
  })
  if (!res.ok || !res.body) throw new Error(`could not fetch the ${part} files (${res.status})`)
  return Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
}
// A packed job's archive (packed), written as it comes to one file; tar then reads it through to its end, which says
// whether it came whole, as unpacking it here did.
const CODE_TAR = '.code.tar', INPUT_TAR = '.input.tar'
async function fetchArchive(auth: string, id: number, part: string, file: string) {
  const from = await source(auth, id, part)
  const e = await pipeline(from, createWriteStream(file)).then(() => null, (e: Error) => e)
  if (e) throw new Error(`could not fetch the ${part} files: ${e.message}`)
  const listed = await new Promise<{ code: number | null; err: string }>(done => {
    const c = spawn('tar', ['-tf', file], { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    c.stderr.on('data', d => { err += d })
    c.on('error', x => done({ code: -1, err: x.message }))
    c.on('close', code => done({ code, err }))
  })
  if (listed.code !== 0) throw new Error(`could not unpack the ${part} files: ${listed.err.trim() || `tar ended ${listed.code}`}`)
}
// kept: where this archive is kept on this machine (--source-cache), read from there instead of from the site
async function unpack(auth: string, id: number, part: string, dir: string, kept = '') {
  const from = kept ? createReadStream(await stored(auth, id, part, kept)) : await source(auth, id, part)
  mkdirSync(dir, { recursive: true })
  const tar = spawn('tar', ['-xf', '-', '-C', dir], { stdio: ['pipe', 'ignore', 'pipe'] })
  let stderr = ''
  tar.stderr.on('data', d => { stderr += d })
  const closed = new Promise<number | null>(done => tar.on('close', done))
  const sent = pipeline(from, tar.stdin).catch((e: Error) => e)
  const [code, e] = await Promise.all([closed, sent])
  const broke = e && !['ERR_STREAM_PREMATURE_CLOSE', 'EPIPE', 'ERR_STREAM_DESTROYED'].includes((e as { code?: string }).code ?? '')
  if (kept && (broke || code !== 0)) rmSync(kept, { force: true }) // a kept archive that did not unpack goes: the next try fetches from the site
  if (broke) throw new Error(`could not fetch the ${part} files: ${(e as Error).message}`) // the response broke off, even if what came looked whole
  if (code !== 0) throw new Error(`could not unpack the ${part} files: ${stderr.trim() || `tar ended ${code}`}`)
}

// A commit's whole tree from this machine's mirror of its repository (--source-git: a batch job's files, and what a
// check with no plan judges): where the mirror is, once it holds the commit, or why it cannot give it (the files
// then come from the site). A whole tree a job, fetched from the
// site, filled its line however much of it the runner had fetched before (fed-centre, 11-15: 29 archives packed at
// once, 28 of whole trees of 240 to 565 MB); from a mirror only the objects it lacks cross it. The mirror is a bare
// repository holding every branch, fetched when it lacks the commit: no shallow or partial fetch, since it must pack
// any commit by itself. One fetch a repository at a time: jobs that come meanwhile wait for it and look again, and
// fetch once more if it began before their commit was pushed. Reading is asked with the runner's token (a site that keeps
// code to accounts reads it as the runner's, 12-16; it goes in the environment, not the process list) and under the
// runner's own name (the site's edge turns some clients' default names away); a repository the site does not let it
// read is not asked for again. A fetch has ten minutes; one stopped then brought nothing and would bring nothing the
// next time, so the repository is not fetched again for half an hour (a mirror too large for the line in ten minutes
// would otherwise fill it with fetches that never end), and the pack it left half-written goes before the next fetch.
// Nothing else is removed, and git packs the mirror as it sees fit.
const git = (args: string[], ms = 60_000, env: Record<string, string> = {}) => new Promise<{ code: number | null; out: string; err: string }>(done => {
  const p = spawn('git', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: ms, signal: quit.signal, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', ...env } })
  let out = '', err = ''
  p.stdout.on('data', d => { out += d })
  p.stderr.on('data', d => { err += d })
  // code: null when it was stopped (its time ran out), -1 when it did not run (no git here, or the runner is stopping)
  p.on('error', e => done({ code: -1, out, err: (e as { code?: string }).code === 'ENOENT' ? 'git is not installed here' : e.message })).on('close', code => done({ code, out, err }))
})
const fetches = new Map<string, Promise<{ why: string } | { mb: string; s: string }>>()
const denied = new Set<string>() // repositories the site does not let it read
const paused = new Map<string, number>() // repositories whose fetch was stopped at ten minutes, and until when they are left
async function fetchMirror(repo: string, dir: string) {
  const started = Date.now()
  const last = (text: string) => text.trim().split('\n').pop()!.slice(0, 200)
  if (!existsSync(join(dir, 'HEAD'))) {
    mkdirSync(dir, { recursive: true })
    const made = await git(['init', '--bare', '-q', dir])
    if (made.code !== 0) return { why: `no mirror could be made: ${last(made.err)}` }
  }
  // what a fetch that was stopped left half-written
  const packs = join(dir, 'objects', 'pack')
  for (const f of existsSync(packs) ? readdirSync(packs) : []) if (f.startsWith('tmp_pack_')) rmSync(join(packs, f), { force: true })
  // what the mirror holds, in KiB, loose and packed
  const size = async () => (o => ['size', 'size-pack'].reduce((n, k) => n + Number(new RegExp(`^${k}: (\\d+)`, 'm').exec(o)?.[1] ?? 0), 0))((await git(['-C', dir, 'count-objects', '-v'])).out)
  const before = await size()
  const got = await git(['-c', 'credential.helper=', '-c', 'http.userAgent=shuimu-runner', '-C', dir, 'fetch', '--no-tags', '--prune', `${server}/${repo}.git`, '+refs/heads/*:refs/heads/*'], 600_000,
    { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Runner ${token}` })
  if (got.code === 0) return { mb: ((await size() - before) / 1024).toFixed(1), s: ((Date.now() - started) / 1000).toFixed(1) }
  if (/returned error: 40[13]|Authentication failed|could not read Username/.test(got.err)) {
    denied.add(repo)
    console.error(`The site does not let this runner read ${repo} over git (${last(got.err)}): its batch jobs' files come from the site.`)
    return { why: 'the site does not let the mirror read its repository' }
  }
  if (got.code === null) paused.set(repo, Date.now() + 30 * 60_000)
  return { why: got.code === null ? 'the mirror’s fetch was stopped after ten minutes' : `the mirror’s fetch failed: ${last(got.err)}` }
}
async function mirrored(repo: string, sha: string): Promise<{ dir: string; note: string } | { why: string }> {
  if (!/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(repo) || !/^[0-9a-f]{40,64}$/.test(sha)) return { why: 'its repository or commit has a name the mirror does not take' }
  if (denied.has(repo)) return { why: 'the site does not let the mirror read its repository' }
  const dir = join(gitDir, `${repo}.git`)
  const has = async () => (await git(['-C', dir, 'cat-file', '-e', `${sha}^{commit}`])).code === 0
  let note = 'no fetch'
  for (let n = 0; n < 2 && !(await has()); n++) {
    if ((paused.get(repo) ?? 0) > Date.now()) return { why: 'the mirror’s last fetch was stopped after ten minutes, and it is left half an hour' }
    const under = fetches.get(dir)
    const going = under ?? fetchMirror(repo, dir).finally(() => fetches.delete(dir))
    fetches.set(dir, going)
    const got = await going
    if ('why' in got) return got
    note = under ? 'fetched with another job' : `fetched ${got.mb} MB in ${got.s} s`
  }
  return (await has()) ? { dir, note } : { why: `commit ${sha.slice(0, 7)} is not in the mirror after a fetch: it is on no branch` }
}
// The commit's tree out of the mirror, packed as the site packs it and unpacked by the same tar. GNU tar stops reading
// at the archive's end: what git still writes is read and dropped, so that git ends by itself and its exit, with tar's,
// says whether the tree came whole.
async function unpackMirror(id: number, mirror: string, sha: string, dir: string) {
  mkdirSync(dir, { recursive: true })
  const pack = spawn('git', ['--literal-pathspecs', 'archive', '--format=tar', sha], { cwd: mirror, stdio: ['ignore', 'pipe', 'pipe'] })
  const tar = spawn('tar', ['-xf', '-', '-C', dir], { stdio: ['pipe', 'ignore', 'pipe'] })
  let stderr = ''
  for (const p of [pack, tar]) p.stderr.on('data', d => { stderr += d })
  const ended = (p: typeof pack | typeof tar) => new Promise<number | null>(done => p.on('error', () => done(-1)).on('close', done))
  const drain = () => { pack.stdout.unpipe(tar.stdin); pack.stdout.resume() }
  tar.stdin.on('error', drain)
  tar.on('close', drain)
  pack.on('error', () => tar.stdin.end())
  pack.stdout.pipe(tar.stdin)
  const [packed, unpacked] = await Promise.all([ended(pack), ended(tar)])
  if (packed === 0 && unpacked === 0) return
  const why = stderr.trim().split('\n').pop()?.slice(0, 200) || `git ended ${packed}, tar ${unpacked}`
  console.error(`job ${id}: what the mirror packed did not unpack (${why}): its next try takes the files from the site`)
  throw new Error(`could not unpack the code files from the mirror: ${why}`)
}

// The archive of a batch job's files, kept on this machine (--source-cache): the tar as the site packed it, which fetch
// has unzipped, so about the size of the commit's tree, under a name made of the site, the repository and the commit.
// Several jobs are submitted from one commit, and each fetched its whole tree (fed-centre, 11-15: 124 of 156 batch jobs
// on six problems shared a commit with an earlier one, trees of up to 547 MB, and the site's line was full). It is
// fetched into a file beside it and renamed once whole, so what broke off is never under its name; jobs of one commit
// that start together wait for one download. Each use touches it, and after a download the least recently used go
// until the store is within its size (not what is being fetched; what a killed runner left half-fetched goes as the
// oldest). Nothing is removed as the runner stops.
const fetching = new Map<string, Promise<number>>()
async function stored(auth: string, id: number, part: string, file: string) {
  const mb = (bytes: number) => (bytes / 2 ** 20).toFixed(1)
  if (!statSync(file, { throwIfNoEntry: false }) && !fetching.has(file)) {
    const started = Date.now()
    const going = (async () => {
      const from = await source(auth, id, part)
      mkdirSync(cacheDir, { recursive: true })
      const coming = `${file}.${process.pid}-${id}.part`
      try {
        await pipeline(from, createWriteStream(coming, { mode: 0o600 }))
        renameSync(coming, file)
      } catch (e) {
        rmSync(coming, { force: true })
        throw new Error(`could not fetch the ${part} files: ${(e as Error).message}`)
      }
      const all = readdirSync(cacheDir).map(name => ({ path: join(cacheDir, name), is: statSync(join(cacheDir, name), { throwIfNoEntry: false }) })).flatMap(f => (f.is?.isFile() ? [{ path: f.path, size: f.is.size, used: f.is.mtimeMs }] : []))
      let total = all.reduce((n, f) => n + f.size, 0)
      for (const f of all.sort((a, b) => a.used - b.used)) {
        if (total <= cacheBytes) break
        if ([...fetching.keys()].some(k => f.path.startsWith(k))) continue
        rmSync(f.path, { force: true })
        total -= f.size
      }
      return statSync(file).size
    })().finally(() => fetching.delete(file))
    fetching.set(file, going)
    console.log(`job ${id}: source fetched (${mb(await going)} MB, ${((Date.now() - started) / 1000).toFixed(1)} s)`)
    return file
  }
  await fetching.get(file)
  const now = new Date()
  utimesSync(file, now, now)
  console.log(`job ${id}: source from cache (${mb(statSync(file).size)} MB)`)
  return file
}

// A new or changed regular file of the submit directory goes back; symbolic links are skipped, so a job cannot point
// one at a file of this machine. The site keeps at most 5 MB a file and 20 MB a job, and says so when it refuses (413):
// a refused file is not sent again unless it changes, and once the job's 20 MB are full ('full') nothing more is sent
// until the job's end, which frees what the job removed and sends again what fits (tcsx-g3, 11-11: a job writing 130,000
// files sent each refused one again every round, 132,363 refused uploads in an hour). A file over the 20 MB a whole job
// brings back is refused here, unread: a job can leave one of any size, and read whole it filled the runner's memory.
const filled = new Set<number>()
const JOB_BYTES = 20_000_000 // the site's MAX_ALL
async function upload(auth: string, id: number, dir: string, path: string): Promise<'sent' | 'refused' | 'full' | 'failed'> {
  if (filled.has(id)) return 'full'
  const file = join(dir, path)
  const is = lstatSync(file)
  if (is.isSymbolicLink()) return 'sent'
  if (is.size > JOB_BYTES) {
    console.error(`job ${id}: ${path} not kept: ${(is.size / 1e6).toFixed(1)} MB, over the 20 MB a job brings back; not read`)
    return 'refused'
  }
  // sent again when it does not arrive (insist: the site counts a file put twice once); one that never does is thrown,
  // as a failed request was: at a job's end the job is then not ended here, and the site runs it again as a lost one,
  // where ending it without a file it left would keep a result, or a check's verdict without its score, that is not whole
  const res = await insist(`/api/runner/jobs/${id}/outputs/${path.split(sep).map(encodeURIComponent).join('/')}`, auth, { method: 'PUT', body: new Uint8Array(readFileSync(file)) }, 4, 120_000)
  if (!res) throw new Error(`${path} did not reach the site`)
  if (res.ok) return 'sent'
  const why = String((await res.json().catch(() => ({ message: res.status }))).message)
  console.error(`job ${id}: ${path} not kept: ${why}`)
  if (res.status !== 413) return 'failed'
  if (!/at most 20 MB/.test(why)) return 'refused'
  filled.add(id) // the site's words for a job that brought back all it may (src/jobs.ts saveOutput)
  return 'full'
}

// ---- the site's maintainer -------------------------------------------------------------------------------

// One call to the model, given up on after ASK_MS or when the runner stops, and tried once more when the gateway is
// busy; while it waits, an empty log line every half minute keeps the job's lease, as a quiet batch job's log does.
// A call that got no answer says why (its error's cause), which the site takes for no fault of what was read (src/jobs.ts
// readAgain): halted, the runner stopping, in the words a site from before the field reads; unreached, no connection,
// one that broke off, no answer in time, or a 429 or 5xx, whatever its message; gone, the site no longer has the reading
// running (a 409: cancelled, or lost), so nothing more is asked or said. Once the reading's room was raised (below),
// whatever else fails is tokens: its answers need more than one call gives.
const ASK_MS = 270_000
// What is said to the model and what it says: words, or the blocks of a turn that used tools. An answer's blocks go back
// as they came, its thinking among them: a model that thinks takes its own turn back only whole.
type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown } & Record<string, unknown>
type Turn = { role: 'user' | 'assistant'; content: string | Block[] }
// What one reading keeps from call to call: the calls it made and the tokens they took, as the model counted them (said
// with its end); the room an answer gets, raised once for the rest of the reading when one ran out; and whether the site
// still has it running.
// `by` is the same count for each model asked, said only when more than one was (a look's, a fallback's): what a reading
// cost is counted by model. `last` is the model that answered last, whose word the reading's decision is.
type Count = { calls: number; input: number; output: number }
type Tally = Count & { room: number; gone: AbortController; by: Record<string, Count>; last: string }
const tallyOf = (): Tally => ({ calls: 0, input: 0, output: 0, room: maintainTokens, gone: new AbortController(), by: {}, last: '' })
const usageOf = (t: Tally) => (t.calls ? { usage: { calls: t.calls, input: t.input, output: t.output, ...(Object.keys(t.by).length > 1 ? { models: t.by } : {}) } } : {})
const goneError = () => new Error('the site no longer has this reading running', { cause: 'gone' })
// the lease kept while a reading waits, and a 409 taken for what it is
const keepAlive = (id: number, auth: string, t: Tally) => setInterval(() => call(`/api/runner/jobs/${id}/log`, auth, { body: '' }).then(res => { if (res.status === 409) t.gone.abort() }, () => null), 30_000)
// What this reviewer's readings took today (UTC), in tokens in and out (--maintain-day-tokens): kept in a file of this
// user's, so that a restart, which every deploy is, does not start the day again. Past the limit it asks the site for no
// reading (the lease says readings=none) until the day ends: they wait in the queue, and none fails for it.
const spentFile = join(process.env.SHUIMU_RUN_DIR ?? join(homedir(), '.cache', 'shuimu-runner'), `maintain-${createHash('sha256').update(`${server}\n${token}`).digest('hex').slice(0, 12)}.json`)
const today = () => new Date().toISOString().slice(0, 10)
let day = { day: today(), tokens: 0 }
if (dayTokens) try {
  const kept = JSON.parse(readFileSync(spentFile, 'utf8')) as typeof day
  if (kept.day === today() && Number.isFinite(kept.tokens)) day = kept
} catch { /* none kept yet */ }
function spend(tokens: number) {
  if (!dayTokens) return
  const was = spentUp()
  if (day.day !== today()) day = { day: today(), tokens: 0 }
  day.tokens += tokens
  if (!was && spentUp()) console.log(`The readings of ${day.day} (UTC) have taken ${day.tokens} tokens, past --maintain-day-tokens ${dayTokens}: no more are taken until the day ends.`)
  try {
    mkdirSync(dirname(spentFile), { recursive: true, mode: 0o700 })
    writeFileSync(spentFile, JSON.stringify(day), { mode: 0o600 })
  } catch { /* counted in memory all the same */ }
}
const spentUp = () => !!dayTokens && day.day === today() && day.tokens >= dayTokens
type Asked = { text: string; content: Block[]; stop: string }
// tools: what the model may call; closed: it has them before it but may call none now (its budget is used up)
async function ask(messages: Turn[], auth: string, id: number, system: string, model: string, t: Tally, o: { tools?: object[]; closed?: boolean } = {}): Promise<Asked> {
  const alive = keepAlive(id, auth, t)
  const raised = () => t.room > maintainTokens
  const lost = (why: string) => (quit.signal.aborted ? new Error('the runner stopped before the model answered', { cause: 'halted' }) : t.gone.signal.aborted ? goneError() : new Error(why, { cause: raised() ? 'tokens' : 'unreached' }))
  try {
    for (let again = false; ; ) {
      const at = Date.now()
      // a cut that split a character in two (the site's and this runner's are cut by length) is no JSON the API takes
      const res = await fetch(`${modelUrl}/v1/messages`, {
        method: 'POST', signal: AbortSignal.any([AbortSignal.timeout(ASK_MS), quit.signal, t.gone.signal]), headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...modelAuth },
        body: JSON.stringify({ model, max_tokens: t.room, system, messages, ...(maintainEffort ? { output_config: { effort: maintainEffort } } : {}),
          ...(o.tools ? { tools: o.tools, ...(o.closed ? { tool_choice: { type: 'none' } } : {}) } : {}) }, (_, v) => (typeof v === 'string' ? v.toWellFormed() : v)),
      }).catch(e => e as Error)
      // a busy gateway is asked once more; an answer that did not come in time would not come the second time either
      const busy = res instanceof Error ? res.name !== 'TimeoutError' : res.status === 429 || res.status >= 500
      if (busy && !again && !quit.signal.aborted && !t.gone.signal.aborted) {
        again = true
        await sleep(20_000)
        continue
      }
      if (res instanceof Error) throw lost(res.name === 'TimeoutError' ? `the model did not answer within ${ASK_MS / 1000} seconds${raised() ? ` with ${t.room} tokens of room` : ''}: give it a shorter think with --maintain-effort, or a faster model` : res.message)
      // an answer that broke off is no answer; one that is no JSON is the gateway's, unless it came as a 429 or 5xx
      const data = (await res.json().catch((e: Error) => { throw e.name === 'SyntaxError' && !busy ? e : lost(e.message) })) as { content?: Block[]; stop_reason?: string; error?: { message?: string }; usage?: Record<string, number> }
      if (!res.ok) throw new Error(data.error?.message ?? `the model answered ${res.status}`, busy || raised() ? { cause: raised() ? 'tokens' : 'unreached' } : {})
      const u = data.usage ?? {}
      const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output = u.output_tokens ?? 0
      for (const count of [t, (t.by[model] ??= { calls: 0, input: 0, output: 0 })]) {
        count.calls++
        count.input += input
        count.output += output
      }
      t.last = model
      spend(input + output)
      // Cut off by the limit: nothing of it is read (its last whole object may be one the model had just taken back, and a
      // tool's input cut short may still parse). It is asked once more with more room, as much as the speed this call
      // showed lets the model write within ASK_MS (asked for more, the answer came after the call was given up on, and a
      // reading so ended was read again every ten minutes, 11-22 review), and at most --maintain-tokens-max; the room so
      // raised stays for the reading's later calls. Then it is given up and says so (cause tokens): the same question in
      // the same room ends the same way.
      if (data.stop_reason === 'max_tokens') {
        const fits = Math.floor(((u.output_tokens || t.room) / Math.max(1, Date.now() - at)) * ASK_MS * 0.9)
        if (!raised() && Math.min(fits, maintainTokensMax) > t.room) {
          t.room = Math.min(fits, maintainTokensMax)
          continue
        }
        throw new Error(`the model used all ${t.room} tokens before it finished answering${raised() ? `, after a first try with ${maintainTokens}` : ''}: give it more room with --maintain-tokens-max, or a shorter think with --maintain-effort`, { cause: 'tokens' })
      }
      if (data.stop_reason === 'refusal') throw new Error('the model declined to read it')
      const content = data.content ?? []
      return { text: content.filter(b => b.type === 'text').map(b => b.text).join(''), content, stop: data.stop_reason ?? '' }
    }
  } finally {
    clearInterval(alive)
  }
}

// The answer in a reply: the JSON object in it that ends last, parses and that ok accepts. A model may put prose or a
// code fence around its answer, or give an answer, find a fault in it and give it again ("Corrected output:"): the last
// one is the one it stands by. Objects are looked for from every opening brace, strings and escapes minded, so a stray
// brace in the prose before the answer does not hide it; of two that end at the same place the outer comes first.
function objectsIn(text: string): string[] {
  const found: { from: number; to: number }[] = []
  for (const m of [...text.matchAll(/\{/g)].slice(-400)) {
    let depth = 0, inString = false
    for (let i = m.index!; i < text.length; i++) {
      const c = text[i]
      if (inString) {
        if (c === '\\') i++
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === '{') depth++
      else if (c === '}' && !--depth) {
        found.push({ from: m.index!, to: i })
        break
      }
    }
  }
  return found.sort((a, b) => b.to - a.to || a.from - b.from).map(x => text.slice(x.from, x.to + 1))
}
function parsedBy<T>(text: string, ok: (v: Record<string, unknown>) => boolean): T | null {
  for (const span of objectsIn(text))
    try {
      const v = JSON.parse(span) as Record<string, unknown>
      if (v && typeof v === 'object' && !Array.isArray(v) && ok(v)) return v as T
    } catch {}
  return null
}
// One answer from the model that ok accepts; asked once more, with its own answer in front of it, when it gives none.
async function decide<T>(job: Job, auth: string, material: string, system: string, model: string, ok: (v: Record<string, unknown>) => boolean, what: string, tally: Tally): Promise<T> {
  try {
    return await decideWith<T>(job, auth, material, system, model, ok, what, tally)
  } catch (e) {
    // The model declined, or twice gave no answer in the form asked: another one is asked once, where the reviewer
    // names one (--maintain-fallback-model). A call that failed for a cause of its own (not reached, out of room, the
    // runner stopping, the reading gone) ends as it did: another model changes none of those.
    if (!fallbackModel || fallbackModel === model || (e as Error).cause) throw e
    console.log(`job ${job.id}: ${model}: ${(e as Error).message}; asking ${fallbackModel}`)
    return decideWith<T>(job, auth, material, system, fallbackModel, ok, what, tally)
  }
}
async function decideWith<T>(job: Job, auth: string, material: string, system: string, model: string, ok: (v: Record<string, unknown>) => boolean, what: string, tally: Tally) {
  const asked: Turn[] = [{ role: 'user', content: material }]
  let { text } = await ask(asked, auth, job.id, system, model, tally)
  let found = parsedBy<T>(text, ok)
  if (!found) {
    ;({ text } = await ask([...asked, { role: 'assistant', content: text || '(nothing)' }, { role: 'user', content: `That was not one valid JSON object with ${what}. Reply with the JSON object only.` }], auth, job.id, system, model, tally))
    found = parsedBy<T>(text, ok)
  }
  if (!found) throw new Error(`the model did not give ${what}: ${text.slice(0, 200)}`)
  return found
}
const checkLines = (checks: Checks) => checks.map(c => `- ${c.context}: ${c.state}${c.description ? ` — ${c.description}` : ''}`).join('\n') || '(none)'

type Decision = { decision: string; docs?: string; of?: number | null; summary?: string; comment?: string; size?: string; labels?: unknown }
// What its authors wrote, fenced, so a line in it that looks like the material's own headings or like an instruction to
// the maintainer stays inside what is quoted.
const quote = (s: string) => `~~~text\n${s.replace(/~~~/g, '~ ~ ~')}\n~~~`
// What a reading's end says beside it: why it got no answer (ask), and whether the demo reader read it, which reads
// nothing.
// and which model was asked: a verdict by reading names it (src/jobs.ts actOnPull)
const told = (cause: unknown, t?: Tally) => ({ halted: cause === 'halted', ...(cause === 'unreached' || cause === 'tokens' ? { cause } : {}), ...(demoReader ? { demo: true } : { model: t?.last || maintainModel }) })
// ---- a reading that looks further -------------------------------------------------------------------------
//
// One call judges what it is shown. Where that cannot settle a pull request, a reviewer started with --maintain-agent
// has the model look: it asks for files of the commit, searches them, reads what the pull request changes in one, and,
// on a runner that sandboxes its jobs, runs commands on a copy of the commit's files. The site says when (job.maintain
// .look: only readings gate the project, or a document's change was not shown whole) and so does the first reading
// (it would ask for a reproduction). The model is called from here, outside the sandbox: the key and the network never
// enter it. Files are read through the site, from the repository's objects, so a link in the tree leads nowhere; only
// commands run on the copy unpacked here. Everything a tool returns is the author's and goes to the model quoted, with
// whose it is. Its budget is the site's (steps, seconds): near its end the model is asked for its decision with no
// tool left to call, so a look ends in a decision, never in a state to pick up again.
type Step = { tool: string; what: string; ok: boolean; ms: number; out: string }
type Look = NonNullable<Extract<Maintain, { kind: 'pull' }>['look']>
const str = { type: 'string' }, int = { type: 'integer' }
// what each tool brings at most is said, so the model knows a cut answer for one; `from` is what the site said to ask
const MORE = 'An answer that has more says which `from` to ask with for the rest.'
const TOOLS = (run: boolean) => [
  { name: 'read', description: `Read a file of the pull request’s commit, with line numbers: 200 lines from line \`from\` unless \`lines\` says otherwise (400 at most). A line over 400 characters is cut, and says how much of it is left. ${MORE}`, input_schema: { type: 'object', properties: { path: str, from: int, lines: int }, required: ['path'] } },
  { name: 'list', description: `List the files of the commit under a folder (all of them without one), each with its size in bytes, 400 at a time. ${MORE}`, input_schema: { type: 'object', properties: { path: str, from: int } } },
  { name: 'search', description: `Find the lines of the commit’s text files that hold a piece of text: one line of text, exactly as written (no expressions), under a path if one is given; 100 lines at a time. ${MORE}`, input_schema: { type: 'object', properties: { pattern: str, path: str, from: int }, required: ['pattern'] } },
  { name: 'patch', description: `What the pull request changes in one file, as a patch, 12,000 characters at a time. ${MORE}`, input_schema: { type: 'object', properties: { path: str, from: int }, required: ['path'] } },
  ...(run ? [{ name: 'run', description: 'Run one bash command of at most 8,000 characters in a sandbox on a copy of the commit’s files: no network, nothing kept, nothing installed, a minute at most. `dir` is the folder to run it in (the repository’s root without one). What it printed comes back as its start and its end.', input_schema: { type: 'object', properties: { command: str, dir: str }, required: ['command'] } }] : []),
]
// One command on the copy, in a container that can change nothing: no network, a read-only root and a read-only copy,
// a small memory disk for what a script must write (not executable), few processes, and the project's image as it is.
// Its CPUs are the runner's while it runs, as a job's are. What it printed comes back as its first 3,000 and last 5,000
// characters, with how many were left out between them and how it ended: until the 11-22 review it kept the first
// 400,000 and showed the end of those, so a long output's last lines, its verdict, were never seen.
// With --sandbox k8s --k8s-isolated it is a pod as like that container as a pod can be: a read-only root, the copy
// read only, 64 MB of memory for /tmp, no capability, and no network but what the cluster's policy leaves it.
function lookPod(job: Job, name: string, plan: Look, work: string, dir: string, command: string, ms: number) {
  return {
    apiVersion: 'v1', kind: 'Pod',
    metadata: { name, labels: { ...podLabels(job), 'shuimu-look': '1' } },
    spec: {
      restartPolicy: 'Never', automountServiceAccountToken: false, enableServiceLinks: false, terminationGracePeriodSeconds: 2,
      activeDeadlineSeconds: Math.ceil(ms / 1000) + 600,
      ...(Object.keys(k8sNodes).length ? { nodeSelector: k8sNodes } : {}),
      securityContext: { seccompProfile: { type: 'RuntimeDefault' } },
      containers: [{
        name: 'look', image: podImage(plan.image), command: ['bash', '-c', command], workingDir: dir ? `/work/${dir}` : '/work',
        env: [{ name: 'HOME', value: '/tmp' }, { name: 'PYTHONDONTWRITEBYTECODE', value: '1' }],
        resources: {
          requests: { cpu: String(plan.cpus), memory: `${plan.mem_mb}Mi`, 'ephemeral-storage': '1Gi' },
          limits: { cpu: String(plan.cpus), memory: `${plan.mem_mb}Mi`, 'ephemeral-storage': '1Gi' },
        },
        securityContext: { readOnlyRootFilesystem: true, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
        volumeMounts: [{ name: 'work', mountPath: '/work', subPath: relative(k8sStage, work).split(sep).join('/'), readOnly: true }, { name: 'tmp', mountPath: '/tmp' }],
      }],
      volumes: [{ name: 'work', persistentVolumeClaim: { claimName: k8sPvc } }, { name: 'tmp', emptyDir: { medium: 'Memory', sizeLimit: '64Mi' } }],
    },
  }
}
async function sandboxed(job: Job, plan: Look, work: string, n: number, command: string, dir: string, ms: number, gone: AbortSignal) {
  const name = `${containers}${job.id}-look-${n}`
  cpusHeld += plan.cpus
  const pod = k8s ? podChild(name, lookPod(job, name, plan, work, dir, command, ms), '') : null
  const child = pod ?? spawn('docker', ['run', '--rm', '--name', name, '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m', '--pids-limit', '128',
    '--cpus', String(plan.cpus), '--memory', `${plan.mem_mb}m`, '-e', 'HOME=/tmp', '-e', 'PYTHONDONTWRITEBYTECODE=1', '-v', `${work}:/work:ro`, '-w', dir ? `/work/${dir}` : '/work',
    plan.image || 'debian:stable-slim', 'bash', '-c', command], { stdio: ['ignore', 'pipe', 'pipe'] })
  let head = '', tail = '', total = 0, late = false
  const add = (s: string) => {
    total += s.length
    const h = Math.min(s.length, 3000 - head.length)
    head += s.slice(0, h)
    tail = (tail + s.slice(h)).slice(-5000)
  }
  // each stream decoded as it comes, on its own: a character split between two reads stays whole
  for (const s of [child.stdout, child.stderr]) {
    const text = new StringDecoder('utf8')
    s.on('data', (d: Buffer) => add(text.write(d)))
  }
  const stop = () => (pod ? pod.stop() : spawnSync('docker', ['kill', name], { stdio: 'ignore' }))
  // in a pod, its time counts from when it runs, as a job's does
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = () => (timer = setTimeout(() => { late = true; stop() }, ms))
  // and one that has not started in two minutes (no room in the quota, no node) is not waited for further
  const unstarted = pod ? setTimeout(() => { late = true; stop() }, 120_000) : undefined
  if (pod) void pod.started.then(() => { clearTimeout(unstarted); if (!late) arm() })
  else arm()
  const halt = AbortSignal.any([quit.signal, gone])
  halt.addEventListener('abort', stop, { once: true })
  const code = await new Promise<number | null>(done => pod ? pod.on('close', done) : (child as ReturnType<typeof spawn>).on('error', () => done(-1)).on('close', done))
  clearTimeout(timer)
  clearTimeout(unstarted)
  halt.removeEventListener('abort', stop)
  cpusHeld -= plan.cpus
  const left = total - head.length - tail.length
  const shown = left > 0 ? `${head}\n[… ${left} characters left out …]\n${tail}` : head + tail
  return { ok: code === 0 && !late, text: `${shown}${shown.endsWith('\n') || !shown ? '' : '\n'}[${late ? `stopped after ${Math.round(ms / 1000)} seconds` : `exit ${code}`}]` }
}
const plain = (p: unknown) => (typeof p === 'string' && p.length <= 400 && !p.includes('\0') && !p.startsWith('-') && !p.startsWith('/') && !p.split('/').includes('..') ? p.replace(/\/+$/, '') : null)
// steps: the caller's, so that what a look did is said with the reading however it ended
async function look(job: Job, m: Extract<Maintain, { kind: 'pull' }>, auth: string, material: string, first: Decision | undefined, ok: (v: Record<string, unknown>) => boolean, tally: Tally, steps: Step[]) {
  const plan = m.look!, until = Date.now() + plan.seconds * 1000, canRun = plan.run && (sandbox === 'docker' || (k8s && k8sIsolated))
  const tools = TOOLS(canRun)
  let work = '' // the copy of the commit's files that commands run on: fetched when the first one is asked
  // the lease is kept while a tool works too: fetching a large commit's files for the first command can outlast it
  const alive = keepAlive(job.id, auth, tally)
  // why it has no run tool, as it is
  const noRun = canRun ? '' : ` You have no run tool: ${plan.run ? 'this reviewer has no sandbox to run commands in' : m.request ? 'the site runs no command of a request' : 'the site runs commands only in an image it tries checks in, and this project’s is not one'}. What only a run could show is still to be reproduced by someone.`
  const messages: Turn[] = [{ role: 'user', content: [material,
    ...(first ? [`## What a first reading decided, from the above alone\n\n${quote(JSON.stringify({ decision: first.decision, docs: first.docs, summary: first.summary, comment: first.comment }, null, 1))}\n\nIt could look at nothing more and run nothing. Check what it could not.`] : []),
    ...(m.seen && (m.seen.cut.length || m.seen.hidden.length) ? [`## What the change above does not show\n\nCut short: ${m.seen.cut.join(', ') || '(none)'}. Left out: ${m.seen.hidden.slice(0, 40).join(', ') || '(none)'}${m.seen.hidden.length > 40 ? `, and ${m.seen.hidden.length - 40} more (list them)` : ''}. Read what your decision needs of them.`] : []),
    `## Your budget\n\n${plan.steps} tool calls and ${Math.round(plan.seconds / 60)} minutes at most.${noRun}`,
  ].join('\n\n') }]
  const use = async (name: string, input: Record<string, unknown>): Promise<{ ok: boolean; text: string; what: string; whose: string }> => {
    const theirs = 'From the pull request’s commit, written by its author:'
    if (name === 'run' && canRun) {
      const command = typeof input.command === 'string' ? input.command : '', dir = input.dir == null || input.dir === '' ? '' : plain(input.dir)
      const what = `${dir ? `${dir}$ ` : ''}${command}`
      // refused whole when too long: cut, it ran another command than the one written (an assert past the cut, say)
      if (!command.trim() || command.length > 8000 || dir === null) return { ok: false, text: 'command: one bash command, at most 8,000 characters; dir: a folder inside the repository.', what, whose: '' }
      if (!work) {
        // the copy is the commit's once it unpacked whole: one that broke off goes, and the next command fetches it again
        // with --sandbox k8s, on the volume its pods mount
        const copy = mkdtempSync(k8s ? join(k8sStage, k8sSub, 'jobs', `look-${job.id}-`) : join(tmpdir(), `scienceslack-look-${job.id}-`))
        try {
          await unpack(auth, job.id, 'input', copy)
          chmodSync(copy, 0o755) // an image whose user is not root reads it too
        } catch (e) {
          rmSync(copy, { recursive: true, force: true })
          throw e
        }
        work = copy
      }
      const ran = await sandboxed(job, plan, work, steps.length + 1, command, dir, Math.max(5000, Math.min(60_000, until - Date.now() - 30_000)), tally.gone.signal)
      return { ...ran, what, whose: 'What your command printed, run in the sandbox on the author’s files. A script’s output shows what the script prints, no more:' }
    }
    if (!['read', 'list', 'search', 'patch'].includes(name)) return { ok: false, text: `There is no tool ${name}.`, what: name, whose: '' }
    const what = [input.pattern != null ? JSON.stringify(input.pattern) : '', typeof input.path === 'string' ? input.path : '', typeof input.from === 'number' && input.from > 1 ? `from ${input.from}` : ''].filter(Boolean).join(' ') || '(the root)'
    const res = await call(`/api/runner/jobs/${job.id}/look`, auth, { json: { tool: name, path: input.path, pattern: input.pattern, from: input.from, lines: input.lines }, signal: AbortSignal.any([AbortSignal.timeout(30_000), tally.gone.signal]) })
    if (res.status === 409) tally.gone.abort()
    const said = (await res.json().catch(() => ({}))) as { text?: string; next?: number; message?: string }
    if (!res.ok) return { ok: false, text: said.message ?? `The site answered ${res.status}.`, what, whose: '' }
    return { ok: true, text: `${said.text ?? ''}${said.next ? `\n[there is more: ask again with from ${said.next}]` : ''}`, what, whose: theirs }
  }
  try {
    for (let closed = false; ; ) {
      const got = await ask(messages, auth, job.id, plan.system, lookModel, tally, { tools, closed })
      const calls = closed ? [] : got.content.filter(b => b.type === 'tool_use' && typeof b.id === 'string')
      if (got.stop !== 'tool_use' || !calls.length) {
        let found = parsedBy<Decision>(got.text, ok)
        if (!found) {
          // asked once more, as a first reading is, with its own answer before it and no tool to call
          // (a call it still made is answered, as every call must be, before the words)
          const stray: Block[] = got.content.filter(b => b.type === 'tool_use' && typeof b.id === 'string').map(b => ({ type: 'tool_result', tool_use_id: b.id, content: 'Not done: your budget is used up.', is_error: true }))
          const again = await ask([...messages, { role: 'assistant', content: got.content.length ? got.content : '(nothing)' },
            { role: 'user', content: [...stray, { type: 'text', text: 'That was not one valid JSON object with a decision. Reply with the JSON object only.' }] }], auth, job.id, plan.system, lookModel, tally, { tools, closed: true })
          found = parsedBy<Decision>(again.text, ok)
          if (!found) throw new Error(`the model did not give a decision after looking: ${again.text.slice(0, 200)}`)
        }
        return found
      }
      messages.push({ role: 'assistant', content: got.content })
      const results: Block[] = []
      for (const b of calls) {
        if (tally.gone.signal.aborted) throw goneError()
        if (steps.length >= plan.steps || Date.now() > until - 45_000) {
          results.push({ type: 'tool_result', tool_use_id: b.id, content: 'Not done: your budget is used up.', is_error: true })
          continue
        }
        const at = Date.now(), name = String(b.name), input = b.input && typeof b.input === 'object' ? (b.input as Record<string, unknown>) : {}
        const did = await use(name, input).catch((e: Error) => ({ ok: false, text: e.message, what: name, whose: '' }))
        steps.push({ tool: name, what: did.what.slice(0, 300), ok: did.ok, ms: Date.now() - at, out: did.text.slice(0, 600) })
        console.log(`job ${job.id}: step ${steps.length}: ${name} ${did.what.slice(0, 120)}${did.ok ? '' : ' (failed)'}`)
        results.push({ type: 'tool_result', tool_use_id: b.id, content: `${did.whose}${did.whose ? '\n' : ''}${quote(did.text)}`, ...(did.ok ? {} : { is_error: true }) })
      }
      closed = steps.length >= plan.steps || Date.now() > until - 45_000
      if (closed) results.push({ type: 'text', text: 'Your budget is used up: you can call no more tools. Decide now from what you have checked, as your instructions say for a check you could not finish.' })
      messages.push({ role: 'user', content: results })
    }
  } finally {
    clearInterval(alive)
    if (work) rmSync(work, { recursive: true, force: true })
  }
}

async function maintain(job: Job, m: Maintain, auth: string) {
  const tally = tallyOf()
  // cancelled, or lost to this runner while it read: the site has it no longer, and nothing more is said of it
  const gone = () => tally.gone.signal.aborted && (console.log(`job ${job.id}: the site no longer has it running: nothing is said of it`), true)
  if ('text' in m) {
    const what = m.what
    console.log(`job ${job.id}: reading ${what}`)
    let answer: Record<string, unknown> | undefined, summary = '', cause: unknown
    try {
      if (demoReader) summary = 'Demo reader: not read, as this site has no model key.'
      else answer = await decide<Record<string, unknown>>(job, auth, m.text, m.system, maintainModel, v => (m.needs ?? []).every(k => k in v), 'an answer', tally)
      summary ||= String(answer?.summary ?? '').slice(0, 200)
    } catch (e) {
      summary = `The maintainer could not read it: ${(e as Error).message}`
      cause = (e as Error).cause
    }
    if (gone()) return
    await call(`/api/runner/jobs/${job.id}/log`, auth, { body: `# ${what}\n\n${summary}\n${answer ? `\n~~~json\n${JSON.stringify(answer, null, 1)}\n~~~\n` : ''}` }).catch(() => null)
    await finish(job.id, auth, { exit_code: answer || demoReader ? 0 : 2, timed_out: false, summary, ...(answer ? { answer } : {}), ...usageOf(tally), ...told(cause, tally) })
    console.log(`job ${job.id}: ${what}: ${summary}`)
    return
  }
  const what = m.kind === 'pull' ? `pull request #${m.pull.number}` : `issue #${m.issue.number}`
  console.log(`job ${job.id}: reading ${what} of ${m.project}`)
  const material = m.kind === 'pull' ? [
    `Project ${m.project}${m.request ? ', a request' : ''}. A pull request: #${m.pull.number}${m.pull.author ? ` by @${m.pull.author}` : ''}, ${m.pull.head} into ${m.pull.base}, head ${m.commit}.`,
    `## The pull request\n\n${quote(`${m.pull.title}\n\n${m.pull.body || '(no description)'}`)}`,
    `## The issue it serves\n\n${m.issue ? `#${m.issue.number}\n\n${quote(`${m.issue.title}\n\n${m.issue.body}`)}` : '(none named)'}`,
    `## Checks on its head\n\n${checkLines(m.checks)}`,
    `## Reviews and comments so far\n\n${m.said.map(t => `- ${t.kind} by @${t.by}:\n${quote(t.body)}`).join('\n') || '(none)'}`,
    `## The repository's documents after the merge: ${m.docs.count} Markdown files, ${m.docs.total_kb} KB (caps: ${m.docs.caps}), largest first\n\n${m.docs.files.map(f => `- ${f.path}: ${(f.size / 1024).toFixed(1)} KB`).join('\n')}`,
    `## The problem (the start of README.md)\n\n${m.statement == null ? '(none)' : quote(m.statement)}`,
    ...(m.guidance ? [`## What this project asks of its maintainer (AGENTS.md, as approved)\n\n${m.guidance}`] : []),
    `## The change\n\n${m.diff ? quote(m.diff) : '(empty)'}`,
  ] : [
    `Project ${m.project}${m.request ? ', a request' : ''}. A new issue: #${m.issue.number}${m.issue.author ? ` by @${m.issue.author}` : ''}${m.parent ? `, under #${m.parent.number}` : ''}.`,
    `## The new issue\n\n${quote(`${m.issue.title}\n\n${m.issue.body || '(no description)'}`)}`,
    ...(m.parent ? [`## The issue it is under\n\n#${m.parent.number}\n\n${quote(m.parent.title)}`] : []),
    ...(m.request ? [`## The request (its README.md, whole)\n\n${m.statement == null ? '(too long to read: over 6,000 characters)' : quote(m.statement)}`] : []),
    `## The project's open issues\n\n${m.open.map(i => `- #${i.number}\n${quote(`${i.title}\n\n${i.body}`)}`).join('\n') || '(none)'}`,
  ]
  const ok = (v: Record<string, unknown>) => m.kind === 'pull'
    ? ['merge', 'request_changes', 'reproduce', 'close', 'escalate'].includes(String(v.decision)) && ['pass', 'fail'].includes(String(v.docs))
    : ['keep', 'duplicate', ...(m.request ? ['close'] : [])].includes(String(v.decision))
  let out: Decision = { decision: 'error' }, cause: unknown, single: Decision | undefined, looked: Decision | undefined, lookFailed = '', looking = false
  const steps: Step[] = []
  // looking further: for a pull request, on a reviewer started with --maintain-agent, where the site allows it; advice
  // once a head and its rules, which the site says (look.advised): read again, the head was advised on already
  const plan = m.kind === 'pull' && maintainAgent && !demoReader && !(maintainAgent === 'advise' && m.look?.advised) ? m.look : undefined
  try {
    if (demoReader) out = m.kind === 'issue' ? { decision: 'keep', size: 's', summary: 'Demo reader: let through without reading, as this site has no model key.' }
      : { decision: 'error', summary: 'Demo reader: deliveries are not read without a model; the requester decides.' }
    else {
      // where only readings gate the project and the look decides, the look is the reading: no call before it
      if (!(plan?.first && maintainAgent === 'decide')) single = await decide<Decision>(job, auth, material.join('\n\n'), m.system, maintainModel, ok, 'a decision', tally)
      if (plan && m.kind === 'pull' && (plan.first || plan.cut || single?.decision === 'reproduce')) {
        console.log(`job ${job.id}: looking further at ${what}${single ? ` (a first reading: ${single.decision})` : ''}`)
        looking = true
        try {
          looked = await look(job, m, auth, material.join('\n\n'), single, ok, tally, steps)
        } catch (e) {
          // A look that failed is said with the reading. Where it only advises, the first reading stands. Where it
          // decides, the reading ends as the look did, to be read again as its cause says: the first reading's word
          // would stand for what the look was there to check (a merge with ci/docs from documents cut short, 11-22).
          lookFailed = (e as Error).message
          if (!single || maintainAgent === 'decide' || ['halted', 'gone'].includes(String((e as Error).cause))) throw e
        }
      }
      out = (maintainAgent === 'decide' && looked) || single || looked || out
    }
  } catch (e) {
    out.summary = `The maintainer could not decide: ${(e as Error).message}`
    cause = (e as Error).cause
  }
  if (gone()) return
  const summary = String(out.summary ?? out.comment ?? '').slice(0, 200)
  const brief = (d?: Decision) => (d ? { decision: d.decision, docs: d.docs, summary: String(d.summary ?? '').slice(0, 200), comment: String(d.comment ?? '').slice(0, 2000) } : undefined)
  const trail = looking ? `\n## Looking further${maintainAgent === 'advise' ? ' (advice: the decision above is the first reading’s)' : ''}\n\n${steps.map((x, i) => `${i + 1}. ${x.tool} ${x.what}${x.ok ? '' : ' (failed)'}, ${(x.ms / 1000).toFixed(1)} s`).join('\n') || '(no step)'}\n\n${
    looked ? `It would decide **${looked.decision}**${looked.docs ? `; documents: **${looked.docs}**` : ''}. ${looked.comment ?? looked.summary ?? ''}` : `It gave no decision: ${lookFailed}`}\n` : ''
  await call(`/api/runner/jobs/${job.id}/log`, auth, { body: `# ${what}\n\nDecision: **${out.decision}**${out.docs ? `; documents: **${out.docs}**` : ''}. ${summary}\n\n${out.comment ?? ''}\n${trail}${tally.calls ? `\n${tally.calls} call${tally.calls === 1 ? '' : 's'} to the model: ${tally.input} tokens in, ${tally.output} out.\n` : ''}` }).catch(() => null)
  // the job's state says whether the reading was done; what it found goes with it
  await finish(job.id, auth, {
    exit_code: out.decision === 'error' ? 2 : 0, timed_out: false, summary: `${out.decision}${out.docs ? `, documents ${out.docs}` : ''}: ${summary}`,
    ...(out.decision === 'error' ? {} : { decision: out.decision, docs: out.docs, comment: String(out.comment ?? summary).slice(0, 2000), ...(typeof out.of === 'number' ? { of: out.of } : {}), ...(['s', 'm', 'l'].includes(String(out.size)) ? { size: out.size } : {}), ...(Array.isArray(out.labels) ? { labels: out.labels.filter(l => typeof l === 'string').slice(0, 8) } : {}) }),
    ...usageOf(tally),
    ...(looking ? { steps, single: brief(single), looked: brief(looked), mode: maintainAgent, ...(lookFailed ? { failed: lookFailed.slice(0, 300) } : {}) } : {}),
    ...told(cause, tally),
  })
  console.log(`job ${job.id}: ${what}: ${out.decision}${out.docs ? `, documents ${out.docs}` : ''}${steps.length ? `, after ${steps.length} step${steps.length === 1 ? '' : 's'}` : ''}`)
}

// Lease and run jobs, `slots` at a time and `tables` tables beside them, for as long as the site accepts this runner and
// it is not stopped: one poller that keeps leasing while there is a place free, asks only for the kind that has one and
// for what fits the GPUs free, and waits only when there is no work, or when every place is taken.
const running = new Set<Promise<unknown>>(), seated = new Set<Promise<unknown>>()
const stopped = new Promise(resolve => quit.signal.addEventListener('abort', resolve))
// here, where everything the trim uses is defined (from the top, `written` was not yet, and the trim threw)
if (buildCacheBytes && sandbox === 'docker') void sweepStores().catch(e => console.error(`the build cache was not swept: ${(e as Error).message}`))
if (keepImagesMs && sandbox === 'docker') {
  const prune = () => pruneImages().catch(e => console.error(`old images were not removed: ${(e as Error).message}`))
  void prune()
  setInterval(prune, 6 * 3_600_000).unref()
}
let crowded = false // whether the disks had no room for another job when last asked (--min-free), said once each way
while (!quit.signal.aborted) {
  // a place for a job, and room on the disks for what it will write (roomy): without it only tables are leased, and the
  // runner asks again at the next poll, or as soon as a job ends
  const room = running.size < slots ? roomy() : null
  if (room && room.ok === crowded) {
    crowded = !room.ok
    const gb = (n: number) => `${(n / 2 ** 30).toFixed(0)} GB`
    console.log(crowded
      ? `disk: ${gb(room.free)} free, ${gb(room.owed)} still to be written by the ${running.size} job${running.size === 1 ? '' : 's'} running: no job is leased until there is room for one more above --min-free ${gb(minFree)}`
      : `disk: room again (${gb(room.free)} free, ${gb(room.owed)} still to be written): jobs are leased`)
  }
  const jobsFull = running.size >= slots || crowded, tablesFull = seated.size >= tables
  if (jobsFull && tablesFull) {
    await Promise.race([stopped, ...running, ...seated, ...(crowded ? [sleep(pollMs)] : [])])
    continue
  }
  // A lease that does not answer within a minute, or whose answer the line cuts off, is asked again at the next poll:
  // thrown, the cut answer took the runner down with every job on it. The site counts a job so leased lost once its
  // lease runs out, and runs it again.
  const res = await call(`/api/runner/lease?gpus=${gpuFree.length}${cpuCap ? `&cpus=${cpusFree()}` : ''}${jobsFull ? '&tables=only' : tablesFull ? '&tables=none' : ''}${spentUp() ? '&readings=none' : ''}${(full => (full == null ? '' : `&disk=${full}`))(fullest())}`, `Runner ${token}`, { method: 'POST', signal: AbortSignal.timeout(60_000) }).catch(() => null)
  if (res?.status === 401) {
    console.error('The site no longer accepts this runner token.')
    process.exit(1)
  }
  const leased = res?.status === 200 ? ((await res.json().catch((e: Error) => console.error(`The site's answer to a lease broke off (${e.message}); asking again.`))) as Job | undefined) : undefined
  if (leased) {
    const place = leased.kind === 'room' ? seated : running
    const job = execute(leased).catch(e => console.error(`job failed: ${e.message}`)).finally(() => place.delete(job))
    place.add(job)
    continue
  }
  await Promise.race([sleep(pollMs), stopped, ...running, ...seated])
}
await Promise.all([...running, ...seated])
console.log('Stopped.')
process.exit(0)
