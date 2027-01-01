//! A minimal PE32+ image with the policy carrier resource, shared by the tests that need the
//! debug adapter to read a Windows carrier. Included with `#[path]`.

// The geometry of the synthetic PE32+ image the Windows tests feed the `pe` reader.
const PE_OFFSET: usize = 0x40;
const PE_OPTIONAL_LEN: usize = 0xF0;
const PE_OPTIONAL: usize = PE_OFFSET + 4 + 20;
const PE_SECTION_TABLE: usize = PE_OPTIONAL + PE_OPTIONAL_LEN;
const PE_DIRECTORY_BASE: usize = PE_OPTIONAL + 112;
pub const PE_RAW_OFFSET: usize = 0x200;
pub const PE_RAW_LEN: usize = 0x400;
pub const PE_SECTION_VA: u32 = 0x1000;
const PE_CARRIER_IN_SECTION: usize = 0xA0;
const PE_CERTIFICATE_LEN: usize = 16;
const PE_RESOURCE_TYPE_RCDATA: u32 = 10;
const PE_RESOURCE_NAME: &str = "VELES_POLICY_CARRIER";
/// Offset of the language directory's single data entry inside the resource section.
pub const PE_CARRIER_DATA_ENTRY: usize = 0x88;

fn put_u16(image: &mut [u8], offset: usize, value: u16) {
    image[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
}

pub fn put_u32(image: &mut [u8], offset: usize, value: u32) {
    image[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

/// A minimal PE32+ image whose only section carries an `RT_RCDATA`/`VELES_POLICY_CARRIER`
/// resource and whose terminal certificate table ends the file. Test support only; mirrors the
/// fixture the `pe` unit tests use.
pub fn minimal_pe_image(carrier: &[u8]) -> Vec<u8> {
    let certificate_offset = PE_RAW_OFFSET + PE_RAW_LEN;
    let mut image = vec![0u8; certificate_offset + PE_CERTIFICATE_LEN];
    image[..2].copy_from_slice(b"MZ");
    put_u32(&mut image, 0x3C, PE_OFFSET as u32);
    image[PE_OFFSET..PE_OFFSET + 4].copy_from_slice(b"PE\0\0");
    let coff = PE_OFFSET + 4;
    put_u16(&mut image, coff, 0x8664);
    put_u16(&mut image, coff + 2, 1);
    put_u16(&mut image, coff + 16, PE_OPTIONAL_LEN as u16);
    put_u16(&mut image, PE_OPTIONAL, 0x20b);
    put_u32(&mut image, PE_OPTIONAL + 108, 16);
    put_u32(&mut image, PE_DIRECTORY_BASE + 16, PE_SECTION_VA);
    put_u32(&mut image, PE_DIRECTORY_BASE + 20, 0x100);
    put_u32(
        &mut image,
        PE_DIRECTORY_BASE + 32,
        certificate_offset as u32,
    );
    put_u32(
        &mut image,
        PE_DIRECTORY_BASE + 36,
        PE_CERTIFICATE_LEN as u32,
    );
    image[PE_SECTION_TABLE..PE_SECTION_TABLE + 5].copy_from_slice(b".rsrc");
    put_u32(&mut image, PE_SECTION_TABLE + 8, PE_RAW_LEN as u32);
    put_u32(&mut image, PE_SECTION_TABLE + 12, PE_SECTION_VA);
    put_u32(&mut image, PE_SECTION_TABLE + 16, PE_RAW_LEN as u32);
    put_u32(&mut image, PE_SECTION_TABLE + 20, PE_RAW_OFFSET as u32);

    let resource = |offset: usize| PE_RAW_OFFSET + offset;
    put_u16(&mut image, resource(0) + 14, 1);
    put_u32(&mut image, resource(0x10), PE_RESOURCE_TYPE_RCDATA);
    put_u32(&mut image, resource(0x14), 0x8000_0018);
    put_u16(&mut image, resource(0x18) + 12, 1);
    put_u32(&mut image, resource(0x28), 0x8000_0040);
    put_u32(&mut image, resource(0x2C), 0x8000_0070);
    let name: Vec<u16> = PE_RESOURCE_NAME.encode_utf16().collect();
    put_u16(&mut image, resource(0x40), name.len() as u16);
    for (index, unit) in name.iter().enumerate() {
        put_u16(&mut image, resource(0x42 + index * 2), *unit);
    }
    put_u16(&mut image, resource(0x70) + 14, 1);
    put_u32(&mut image, resource(0x80), 0x409);
    put_u32(&mut image, resource(0x84), 0x88);
    put_u32(
        &mut image,
        resource(PE_CARRIER_DATA_ENTRY),
        PE_SECTION_VA + PE_CARRIER_IN_SECTION as u32,
    );
    put_u32(
        &mut image,
        resource(PE_CARRIER_DATA_ENTRY + 4),
        carrier.len() as u32,
    );
    image[resource(PE_CARRIER_IN_SECTION)..resource(PE_CARRIER_IN_SECTION) + carrier.len()]
        .copy_from_slice(carrier);
    image
}

/// A genuinely unsigned image, exactly like the Windows debug producer writes it: the named
/// resource is embedded, but the certificate directory is empty and no certificate bytes follow
/// the last section. The release reader refuses this image by design; the debug adapter must not.
pub fn unsigned_pe_image(carrier: &[u8]) -> Vec<u8> {
    let mut image = minimal_pe_image(carrier);
    image.truncate(PE_RAW_OFFSET + PE_RAW_LEN);
    put_u32(&mut image, PE_DIRECTORY_BASE + 32, 0);
    put_u32(&mut image, PE_DIRECTORY_BASE + 36, 0);
    image
}
