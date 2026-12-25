# Google Cloud sketch for the two WhatsApp services (PIOLET and Doctor).
#
# Shape: one Cloud Run service per app, each with its own service account (runtime identity),
# reading its secrets from Secret Manager and its data from one Cloud SQL PostgreSQL instance.
# Meta calls the services' public URL (/webhook); the HMAC signature check in the code is what
# authenticates those calls, so the services allow unauthenticated invocations.
#
# Not applied: this is the target architecture. The demo runs locally (see README).

terraform {
  required_version = ">= 1.9"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "8.12.0"
    }
  }
  # Remote state, created once by hand:
  # backend "gcs" { bucket = "<project>-tfstate", prefix = "whatsapp-agents" }
}

# ---------------------------------------------------------------------------------------------
# Parameters
# ---------------------------------------------------------------------------------------------

variable "project_id" {
  description = "GCP project id"
  type        = string
}

variable "region" {
  description = "Region of Cloud Run, Cloud SQL and Artifact Registry"
  type        = string
  default     = "europe-west1"
}

variable "images" {
  description = "Container image per app, e.g. europe-west1-docker.pkg.dev/<project>/agents/piolet:<git sha>"
  type = object({
    piolet = string
    doctor = string
  })
}

variable "piolet_phone_number_id" {
  description = "Meta Phone number ID of PIOLET's WhatsApp number (the configurable demo number)"
  type        = string
}

provider "google" {
  project = var.project_id
  region  = var.region
}

locals {
  apps = {
    piolet = {
      image   = var.images.piolet
      db_name = "piolet"
      secrets = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "LLM_API_KEY", "PIOLET_ADMIN_PASSWORD", "PIOLET_DATABASE_URL"]
      env = {
        PIOLET_STORAGE         = "postgres"
        WHATSAPP_MODE          = "meta"
        PIOLET_PHONE_NUMBER_ID = var.piolet_phone_number_id
      }
    }
    doctor = {
      image   = var.images.doctor
      db_name = "doctor"
      # The doctor's number and prescriptions live in the database, edited from /admin.
      secrets = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "DOCTOR_ADMIN_PASSWORD", "DOCTOR_DATABASE_URL"]
      env = {
        DOCTOR_STORAGE = "postgres"
        WHATSAPP_MODE  = "meta"
      }
    }
  }

  # One secret per (app, variable): the two apps never read each other's values.
  app_secrets = merge([
    for app, cfg in local.apps : {
      for name in cfg.secrets : "${app}-${name}" => { app = app, name = name }
    }
  ]...)
}

# ---------------------------------------------------------------------------------------------
# APIs
# ---------------------------------------------------------------------------------------------

resource "google_project_service" "apis" {
  for_each           = toset(["run.googleapis.com", "sqladmin.googleapis.com", "secretmanager.googleapis.com", "artifactregistry.googleapis.com"])
  service            = each.value
  disable_on_destroy = false
}

# Images are pushed here by the CI (see .github/workflows/ci.yml).
resource "google_artifact_registry_repository" "agents" {
  repository_id = "agents"
  format        = "DOCKER"
  location      = var.region
  depends_on    = [google_project_service.apis]
}

# ---------------------------------------------------------------------------------------------
# Runtime identities: one service account per service, least privilege
# ---------------------------------------------------------------------------------------------

resource "google_service_account" "runtime" {
  for_each     = local.apps
  account_id   = "${each.key}-runtime"
  display_name = "Cloud Run runtime identity of ${each.key}"
}

# Connect to Cloud SQL through the built-in connector (unix socket /cloudsql/...).
resource "google_project_iam_member" "sql_client" {
  for_each = local.apps
  project  = var.project_id
  role     = "roles/cloudsql.client"
  member   = "serviceAccount:${google_service_account.runtime[each.key].email}"
}

# ---------------------------------------------------------------------------------------------
# Secrets: values are added out of Terraform (gcloud secrets versions add), never in the state
# ---------------------------------------------------------------------------------------------

resource "google_secret_manager_secret" "app" {
  for_each  = local.app_secrets
  secret_id = each.key
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}

# Each runtime identity reads only its own app's secrets.
resource "google_secret_manager_secret_iam_member" "app_reader" {
  for_each  = local.app_secrets
  secret_id = google_secret_manager_secret.app[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.runtime[each.value.app].email}"
}

# ---------------------------------------------------------------------------------------------
# Database: one small PostgreSQL instance, one database per app
# ---------------------------------------------------------------------------------------------

resource "google_sql_database_instance" "main" {
  name             = "agents-pg"
  database_version = "POSTGRES_17"
  region           = var.region
  settings {
    tier              = "db-f1-micro"
    edition           = "ENTERPRISE"
    availability_type = "ZONAL" # REGIONAL in production
    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
    }
    ip_configuration {
      ipv4_enabled = true # reached only through the Cloud SQL connector (IAM), no authorized networks
      ssl_mode     = "ENCRYPTED_ONLY"
    }
  }
  deletion_protection = true
  depends_on          = [google_project_service.apis]
}

resource "google_sql_database" "app" {
  for_each = local.apps
  name     = each.value.db_name
  instance = google_sql_database_instance.main.name
}

# Database users: one per app, password generated and stored in the *_DATABASE_URL secret
# (google_sql_user + random_password, left out of this sketch).

# ---------------------------------------------------------------------------------------------
# Application services
# ---------------------------------------------------------------------------------------------

resource "google_cloud_run_v2_service" "app" {
  for_each            = local.apps
  name                = each.key
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    # The link between the service and its runtime identity.
    service_account = google_service_account.runtime[each.key].email

    scaling {
      # One warm instance: Meta expects a quick 200, and the per-customer queue is in memory.
      min_instance_count = 1
      max_instance_count = 3
    }

    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [google_sql_database_instance.main.connection_name]
      }
    }

    containers {
      image = each.value.image
      ports {
        container_port = 8080
      }
      resources {
        limits = { cpu = "1", memory = "512Mi" }
      }

      dynamic "env" {
        for_each = each.value.env
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = toset(each.value.secrets)
        content {
          name = env.value
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.app["${each.key}-${env.value}"].secret_id
              version = "latest"
            }
          }
        }
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }

      startup_probe {
        http_get {
          path = "/health"
        }
      }
      liveness_probe {
        http_get {
          path = "/health"
        }
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.app_reader, google_project_iam_member.sql_client]
}

# Meta's servers call /webhook without Google credentials: the service is public and the code
# rejects any body whose X-Hub-Signature-256 does not match the app secret. /admin has its own password.
resource "google_cloud_run_v2_service_iam_member" "public" {
  for_each = local.apps
  name     = google_cloud_run_v2_service.app[each.key].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ---------------------------------------------------------------------------------------------
# Described, not written out
# ---------------------------------------------------------------------------------------------
#
# - Migrations: a google_cloud_run_v2_job per app running `npx prisma migrate deploy` with the same
#   image, service account and secrets; the CI executes it before switching traffic.
# - CI identity: Workload Identity Federation pool + provider for GitHub Actions, a "deployer"
#   service account with roles/run.developer, roles/artifactregistry.writer and
#   roles/iam.serviceAccountUser on the two runtime accounts only. No JSON key anywhere.
# - Custom domain + Cloud Armor (rate limit on /webhook) in front of the services, through a
#   global external load balancer with serverless NEGs, when a real domain is used.
# - Monitoring: an alert policy on 5xx ratio and on the "Delivery UNKNOWN" log line of the doctor
#   service (log-based metric), notifying the on-call channel.
# - Voice notes and PDFs are never written to disk; prescriptions stay in PostgreSQL (bytea).
#   With larger volumes, a private Cloud Storage bucket readable only by doctor-runtime.

output "webhook_urls" {
  description = "URLs to paste in Meta's app dashboard (WhatsApp > Configuration > Callback URL)"
  value       = { for app, svc in google_cloud_run_v2_service.app : app => "${svc.uri}/webhook" }
}
