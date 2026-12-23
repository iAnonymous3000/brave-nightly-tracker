//! Narrow FFI for the pinned public address fixtures. The caller owns all
//! buffers. The bridge never retains a pointer or receives account state.

use bech32::{FromBase32, ToBase32};
use std::{slice, str};

type Error = bech32::Error;
type Bech32DecodeVariant = bech32::Variant;
type Bech32DecodeResult = Result<Bech32Decoded, Error>;
include!("brave.rs");

#[no_mangle]
pub unsafe extern "C" fn orchard_format(input: *const u8, size: usize) -> bool {
    validate_orchard_receiver(slice::from_raw_parts(input, size))
}

#[no_mangle]
pub unsafe extern "C" fn address_encode(
    data: *const u8,
    size: usize,
    hrp: *const u8,
    hrp_size: usize,
    output: *mut u8,
    capacity: usize,
) -> usize {
    let Ok(prefix) = str::from_utf8(slice::from_raw_parts(hrp, hrp_size)) else {
        return 0;
    };
    let bytes = slice::from_raw_parts(data, size);
    let Ok(encoded) = bech32::encode(prefix, bytes.to_base32(), bech32::Variant::Bech32m) else {
        return 0;
    };
    if encoded.len() > capacity {
        return 0;
    }
    output.copy_from_nonoverlapping(encoded.as_ptr(), encoded.len());
    encoded.len()
}

#[no_mangle]
pub unsafe extern "C" fn address_decode(
    data: *const u8,
    size: usize,
    hrp: *mut u8,
    hrp_size: *mut usize,
    output: *mut u8,
    capacity: usize,
) -> usize {
    let Ok(address) = str::from_utf8(slice::from_raw_parts(data, size)) else {
        return 0;
    };
    let Ok(decoded) = *decode_bech32(address) else {
        return 0;
    };
    if decoded.variant != bech32::Variant::Bech32m
        || decoded.hrp.len() > *hrp_size
        || decoded.data.len() > capacity
    {
        return 0;
    }
    *hrp_size = decoded.hrp.len();
    hrp.copy_from_nonoverlapping(decoded.hrp.as_ptr(), *hrp_size);
    output.copy_from_nonoverlapping(decoded.data.as_ptr(), decoded.data.len());
    decoded.data.len()
}

#[no_mangle]
pub unsafe extern "C" fn jumble_checksum(
    data: *const u8,
    size: usize,
    personal: *const u8,
    output: *mut u8,
    length: usize,
) {
    let hash = blake2b_simd::Params::new()
        .hash_length(length)
        .personal(slice::from_raw_parts(personal, 16))
        .hash(slice::from_raw_parts(data, size));
    output.copy_from_nonoverlapping(hash.as_bytes().as_ptr(), length);
}
