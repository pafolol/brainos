"""Connect to the first paired Unicorn and save five seconds to CSV."""

import csv
from pathlib import Path

from unicorn import SAMPLE_RATE, UnicornError, UnicornLibrary


DURATION_SECONDS = 5
OUTPUT_FILE = Path(__file__).with_name("unicorn_data.csv")


def main() -> None:
    unicorn = UnicornLibrary()
    print(f"Unicorn API version: {unicorn.api_version:g}")

    serials = unicorn.available_devices(only_paired=True)
    if not serials:
        raise UnicornError(
            "No paired Unicorn was found. Pair it in Windows Bluetooth settings first."
        )

    serial = serials[0]
    print(f"Connecting to {serial}...")

    with unicorn.open(serial) as device, OUTPUT_FILE.open(
        "w", newline="", encoding="utf-8"
    ) as output:
        channel_count = device.channel_count
        writer = csv.writer(output)
        writer.writerow(["sample"] + [f"channel_{i + 1}" for i in range(channel_count)])

        device.start(test_signal=False)
        print(f"Recording {DURATION_SECONDS} seconds ({channel_count} channels)...")

        # UNICORN_GetData blocks until each scan is available at 250 Hz.
        for sample_number in range(DURATION_SECONDS * SAMPLE_RATE):
            values = device.read(scans=1)[0]
            writer.writerow([sample_number, *values])

    print(f"Done. Data saved to {OUTPUT_FILE}")


if __name__ == "__main__":
    try:
        main()
    except (UnicornError, OSError) as error:
        print(f"Error: {error}")
        raise SystemExit(1)
