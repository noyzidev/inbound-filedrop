variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "aws_endpoint" {
  description = "Set to the LocalStack endpoint (e.g. http://localstack:4566). Leave empty for terraform validate only."
  type        = string
  default     = ""
}

variable "landing_bucket" {
  type    = string
  default = "inbound-landing"
}

variable "reports_bucket" {
  type    = string
  default = "inbound-reports"
}

variable "queue_name" {
  type    = string
  default = "inbound-files"
}

variable "dlq_name" {
  type    = string
  default = "inbound-files-dlq"
}

variable "files_table" {
  type    = string
  default = "inbound-file-records"
}
