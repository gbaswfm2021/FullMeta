//! Scenario-neutral stabilization scales for advection–diffusion systems.
//!
//! A caller still selects and verifies the discretization, the appropriate
//! characteristic velocity/diffusivity, and how the time scale enters its
//! weak form. This helper does not register a solver or imply stability.

/// A steady advection–diffusion time scale for positive element length `h`,
/// characteristic speed `u` and diffusivity `nu`:
/// `tau = 1 / hypot(2*u/h, 4*nu/h^2)`. Inputs are SI-consistent quantities.
pub(crate) fn advection_diffusion_time(
    length: f64,
    speed: f64,
    diffusivity: f64,
) -> Result<f64, String> {
    if !length.is_finite()
        || length <= 0.
        || !speed.is_finite()
        || speed < 0.
        || !diffusivity.is_finite()
        || diffusivity < 0.
    {
        return Err(
            "Stabilization needs positive length and finite nonnegative speed and diffusivity."
                .into(),
        );
    }
    let advective_rate = 2. * (speed / length);
    let diffusive_rate = 4. * ((diffusivity / length) / length);
    let rate = advective_rate.hypot(diffusive_rate);
    if !rate.is_finite() || rate <= 0. {
        return Err("Stabilization rate must be finite and nonzero.".into());
    }
    let time = 1. / rate;
    if !time.is_finite() || time <= 0. {
        return Err("Stabilization time exceeds the finite numeric range.".into());
    }
    Ok(time)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_expected_advective_and_diffusive_limits() {
        assert!((advection_diffusion_time(0.1, 5., 0.).unwrap() - 0.01).abs() < 1e-14);
        assert!((advection_diffusion_time(0.1, 0., 0.01).unwrap() - 0.25).abs() < 1e-14);
        let both = advection_diffusion_time(0.1, 5., 0.01).unwrap();
        assert!(both > 0. && both < 0.01);
        assert!((advection_diffusion_time(0.2, 10., 0.04).unwrap() - both).abs() < 1e-14);
    }

    #[test]
    fn rejects_undefined_and_nonfinite_scales() {
        for input in [
            (0., 1., 1.),
            (1., -1., 1.),
            (1., 1., -1.),
            (1., 0., 0.),
            (f64::NAN, 1., 1.),
            (1., f64::INFINITY, 1.),
        ] {
            assert!(advection_diffusion_time(input.0, input.1, input.2).is_err());
        }
    }
}
