package h3util

import (
	"errors"
	"math"
	"testing"
)

func f(v float64) *float64 { return &v }

func TestResolveLatLonValidatesColombia(t *testing.T) {
	ok := [][2]float64{{6.7689832, -73.2842049}, {-5, -82}, {14, -66}, {1.588, -73.184}}
	for _, c := range ok {
		if _, _, err := ResolveLatLon(f(c[0]), f(c[1]), nil); err != nil {
			t.Errorf("%v debería ser válida: %v", c, err)
		}
	}
	bad := [][2]float64{
		{6.7689832, 732842049.0},    // el caso real: lon sin punto decimal
		{6.7689832, -732842049.0},   //
		{732842049.0, -73.28},       // lat corrupta
		{0, 0},                      // null island
		{40.4, -3.7},                // Madrid: coordenada válida pero no es Colombia
		{14.01, -73}, {6.7, -65.99}, // justo fuera del borde
		{math.NaN(), -73}, {6.7, math.Inf(1)},
	}
	for _, c := range bad {
		_, _, err := ResolveLatLon(f(c[0]), f(c[1]), nil)
		if !errors.Is(err, ErrOutOfRange) {
			t.Errorf("%v debería dar ErrOutOfRange, dio %v", c, err)
		}
	}
}

func TestResolveLatLonPlusCodeOutsideColombia(t *testing.T) {
	inside := "67R8MW9W+3J" // Santander
	if _, _, err := ResolveLatLon(nil, nil, &inside); err != nil {
		t.Fatalf("plus code de Santander: %v", err)
	}
	outside := "8FVC9G8F+6W" // Zúrich
	if _, _, err := ResolveLatLon(nil, nil, &outside); !errors.Is(err, ErrOutOfRange) {
		t.Fatalf("plus code fuera de Colombia debe rechazarse: %v", err)
	}
}
