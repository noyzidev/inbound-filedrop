#!/bin/sh
# Named volumes are created as root:root. The partner account (uid 1001)
# must own the drop folder or SFTP writes fail with "Permission denied".
mkdir -p /home/partner/incoming
chown 1001:100 /home/partner/incoming
chmod 775 /home/partner/incoming
