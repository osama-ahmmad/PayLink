# PayLink — Deployment Options Comparison (One Page)

**Scope:** Compares PayLink's current **Local Docker Compose** deployment (9 containers: NestJS API, `migrate`, `notification-worker`, `reconciliation-worker`, PostgreSQL 17, Redis 7, and 3 mock billers) against two real cloud architectures using **AWS (`us-east-1` On-Demand pricing, verified Dec 2026)**.

---

## 1. Side-by-Side Technical & Cost Comparison

| Criterion | Local Docker Compose (Current) | Cloud Option A: Virtual Machine (AWS EC2 + Managed RDS) | Cloud Option B: Managed Containers (AWS ECS Fargate + RDS + ElastiCache) |
|---|---|---|---|
| **Reference Stack** | Single laptop/workstation running `docker compose up -d` | 1× EC2 `t3.small` (2 vCPU, 2 GiB) running Docker Compose + RDS PostgreSQL `db.t4g.micro` (Single-AZ) | ECS Fargate (API `0.5 vCPU/1 GB`, 2 workers `0.25 vCPU/0.5 GB` each) + ALB + RDS PostgreSQL + ElastiCache Redis |
| **Initial Cost** | **$0** (existing developer hardware) | **$0** infrastructure setup; ~1–2 days engineering setup (VPC, security groups, TLS, backups) | **$0** infrastructure setup; ~2–4 days engineering setup (IaC/Terraform, IAM task roles, ALB, ECR) |
| **Operating Cost (Est. Monthly, `us-east-1`, 730 hrs)** | **$0/mo** cloud spend (local power/hardware only) | **~$30–$35/mo fixed** (EC2 `t3.small` ~$15.18 + 30 GB gp3 ~$2.40 + RDS `db.t4g.micro` ~$11.68 + 20 GB gp3 ~$2.30) + minimal egress | **~$80–$115/mo** (Fargate 1 vCPU/2 GB ~$36.04 + ALB ~$16–$22 + RDS ~$14–$28 Multi-AZ + ElastiCache `t4g.micro` ~$12) + usage-based LCU/logs |
| **Cost Structure** | Fixed (zero marginal cloud cost) | Primarily **fixed hourly** compute + storage; small usage-based data transfer | Mix of **fixed** (ALB, RDS, Redis) and **usage-based** (Fargate per-second vCPU/GB, auto-scaled tasks, CloudWatch) |
| **Scaling** | Vertical only (single host CPU/RAM); cannot survive host shutdown | Vertical resize (requires VM reboot/downtime); manual horizontal scaling behind an extra LB | **Automatic horizontal scaling** of API and Redis Streams consumer workers independently without downtime |
| **Availability** | Single point of failure (dev machine off = total outage); no SLA | Single-AZ VM SPoF (~99.5% EC2 instance; RDS automated backups reduce DB data-loss risk) | **Multi-AZ High Availability** across AZs (ALB + multi-task Fargate + Multi-AZ RDS failover, 99.95%+ design) |
| **Maintenance** | Manual local Docker/OS updates & backups | Team patches Linux OS, Docker Engine, Nginx/TLS certs, and VM monitoring; AWS patches RDS | **Lowest ops burden:** AWS patches underlying OS, container runtime, PostgreSQL, and Redis |
| **Security Responsibilities** | Developer owns host OS, firewall, `.env` secrets, and physical laptop security | Shared responsibility: team hardens EC2 OS/SSH, VPC firewall, TLS, and Secrets Manager | Narrowest attack surface: no SSH/VM OS to patch; IAM least-privilege task roles + AWS Secrets Manager + private subnets |
| **Deployment Complexity** | **Low** (2 commands: copy `.env`, `docker compose up -d`; `deploy-local.mjs` + `rollback-local.mjs`) | **Medium** (SSH/SSM deploy scripts, reverse proxy/TLS, systemd/Compose management) | **High** (ECR image registry, task definitions, rolling/blue-green ECS deployments, VPC networking) |
| **Operational Risks** | Laptop sleep/crash, unbacked-up local volume loss, zero external webhook reachability | VM disk/memory exhaustion, single-node outage during upgrades, manual OS patching drift | Higher monthly bill & cloud-bill spikes under unthrottled autoscaling; steeper debugging/IaC learning curve |

---

## 2. Pricing Assumptions & Official Citations

- **Assumptions:** Continuous 24/7 operation (`730 hours/month`) in `us-east-1` (N. Virginia), On-Demand Linux/x86 rates without Savings Plans or Free Tier credits; mock billers excluded from production cloud sizing (replaced by real utility provider APIs); outbound data transfer & CloudWatch logs excluded (~$2–$10/mo extra depending on traffic).
- **Official Provider Pricing References:**
  - AWS EC2 On-Demand Pricing (`t3.small` = `$0.0208/hr`): https://aws.amazon.com/ec2/pricing/on-demand/
  - AWS RDS for PostgreSQL Pricing (`db.t4g.micro` = `$0.016/hr` Single-AZ): https://aws.amazon.com/rds/postgresql/pricing/
  - AWS Fargate Pricing (`$0.04048/vCPU-hr`, `$0.004445/GB-hr`): https://aws.amazon.com/fargate/pricing/
  - AWS ElastiCache & Application Load Balancer Pricing: https://aws.amazon.com/elasticache/pricing/ · https://aws.amazon.com/elasticloadbalancing/pricing/

---

## 3. Recommended Approach for PayLink & Justification

- **Current Phase (Academic Evaluation & Local Development): Local Docker Compose** — Zero cost, instant 2-command reproducibility, automated Prisma migrations (`migrate` service), live `/health/db` probes, and deterministic rollback (`scripts/rollback-local.mjs`).
- **Recommended Production Target: Cloud Option B (AWS ECS Fargate + Multi-AZ RDS PostgreSQL + ElastiCache Redis)** — PayLink holds customer wallet funds and must handle month-end utility payment bursts (`NFR-PERF-01`: 100 req/s) without double-charges or downtime. Option B lets the stateless NestJS API, `notification-worker`, and `reconciliation-worker` scale horizontally and independently while Multi-AZ RDS protects the immutable double-entry ledger with automated point-in-time recovery and zero OS-patching burden. *(For a budget-constrained early pilot/staging environment before launch, Option A — EC2 + RDS at ~$32/mo — is a practical stepping stone.)*
