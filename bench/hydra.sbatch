#!/bin/bash
#SBATCH --job-name=cube-synthetic
#SBATCH --partition=compute
#SBATCH --array=0-23%2
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:25:00
#SBATCH --output=cube-%A_%a.out
#SBATCH --error=cube-%A_%a.err

set -euo pipefail
cd "${SLURM_SUBMIT_DIR:?}"
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) throw Error("Need Node 22+")'
node bench/pilot.mjs case "${SLURM_ARRAY_TASK_ID:?}" "${1:?supply a results directory}"
