provider "aws" {
  region                      = var.aws_region
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_metadata_api_check     = true
  skip_requesting_account_id  = true
  s3_use_path_style           = true

  dynamic "endpoints" {
    for_each = var.aws_endpoint == "" ? [] : [var.aws_endpoint]
    content {
      s3       = endpoints.value
      sqs      = endpoints.value
      dynamodb = endpoints.value
      iam      = endpoints.value
      sts      = endpoints.value
    }
  }
}
